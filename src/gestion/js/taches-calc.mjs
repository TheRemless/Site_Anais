// Tâches (MV-04, 29.11.2026) : ce qui se vérifie sans écran (tests/gestion-taches-mouvement.test.js). L'animation est dans taches-mouvement.mjs.
import { tr } from "./i18n.mjs";

// La grille de mouvement commune (audit du 29.11.2026) : trois durées, une courbe d'entrée et de déplacement, une courbe de sortie.
export const MOUVEMENT = { appui: 100, petit: 180, sortie: 120, annulation: 6000, entree: "cubic-bezier(0.2, 0, 0, 1)", courbeSortie: "cubic-bezier(0.3, 0, 1, 1)" };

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

// Suppression annulable : la tâche est masquée tout de suite et n'est retirée de la base qu'après le délai. « Annuler » avant ce délai ne
// perd rien (aucune écriture n'a eu lieu). Un échec la fait revenir. `planifier` et `deplanifier` sont remplaçables dans les tests.
export function suppressionsDifferees({ supprimer, reussie = () => {}, echec = () => {}, delai = MOUVEMENT.annulation, planifier = (f, ms) => setTimeout(f, ms), deplanifier = (m) => clearTimeout(m) }) {
  const attente = new Map(); // id → { minuteur, partie }
  async function executer(id) {
    const x = attente.get(id);
    if (!x || x.partie) return;
    x.partie = true;
    deplanifier(x.minuteur);
    try {
      await supprimer(id);
      attente.delete(id);
      reussie(id);
    } catch (err) {
      attente.delete(id);
      echec(id, err);
    }
  }
  return {
    masquee: (id) => attente.has(id),
    demander(id) {
      if (attente.has(id)) return false;
      attente.set(id, { partie: false, minuteur: planifier(() => executer(id), delai) });
      return true;
    },
    // true si la suppression est bien annulée ; false si elle est déjà partie vers la base.
    annuler(id) {
      const x = attente.get(id);
      if (!x || x.partie) return false;
      deplanifier(x.minuteur);
      attente.delete(id);
      return true;
    },
    // La page se ferme : ce qui attend part maintenant.
    vider: () => Promise.all([...attente.keys()].map(executer)),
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
