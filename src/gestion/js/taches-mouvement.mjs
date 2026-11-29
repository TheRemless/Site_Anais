// Tâches (MV-04, 29.11.2026) : le redessin d'un écran de tâches sans saut. Les lignes et les blocs qui suivent glissent de leur ancienne
// place à la nouvelle (transform et opacity seulement), le curseur reste sur la ligne ou passe à la suivante, ce qui était tapé reste.
// Mouvement réduit : tout change d'un coup. L'écran est redessiné par le routeur (app.mjs), à qui on le demande comme avant.
import { MOUVEMENT, ligneSuivante, deplacements, enMs } from "./taches-calc.mjs";
import "./feuille-formulaires.mjs";

export const sansMouvement = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Durées et courbes lues sur :root (app.css, puis lot de style) ; la grille de l'audit sert de repli.
export function jetons() {
  const s = getComputedStyle(document.documentElement);
  const lire = (nom) => s.getPropertyValue(nom).trim();
  return {
    petit: enMs(lire("--duree"), MOUVEMENT.petit),
    sortie: enMs(lire("--duree-court"), MOUVEMENT.sortie),
    entree: lire("--courbe-entree") || lire("--courbe") || MOUVEMENT.entree,
    courbeSortie: lire("--courbe-sortie") || MOUVEMENT.courbeSortie,
  };
}

// La ligne quitte sa liste : un fondu court, après que son nouvel état s'est vu. Rend l'animation (à annuler si l'enregistrement échoue).
export function animerSortie(li, { delai = 0 } = {}) {
  if (!li || sansMouvement() || !li.animate) return null;
  const j = jetons();
  return li.animate([{ opacity: 1 }, { opacity: 0 }], { duration: j.sortie, delay: delai, easing: j.courbeSortie, fill: "forwards" });
}

const lignes = (racine) => [...racine.querySelectorAll("li[data-tache]")];
const affichee = (el) => !el.closest("details:not([open]) > :not(summary)") && !el.closest("[hidden]");

// Ce qui peut bouger : les lignes, les titres, les messages de liste vide et tout bloc placé après une liste.
function blocs(racine) {
  const candidats = new Set([...lignes(racine), ...racine.querySelectorAll("h2, summary, p.plus, .vide, .vide-court, .tache-form, .rappels-rapides")]);
  for (const liste of racine.querySelectorAll(".taches-liste")) {
    for (let n = liste; n && n !== racine; n = n.parentElement) for (let s = n.nextElementSibling; s; s = s.nextElementSibling) if (!s.querySelector(".taches-liste")) candidats.add(s);
  }
  // Un bloc contenu dans un autre bloc bouge avec lui : le déplacer aussi doublerait le mouvement.
  const retenus = [...candidats].filter((x) => affichee(x) && ![...candidats].some((y) => y !== x && y.contains(x)));
  const rangs = new Map();
  return new Map(
    retenus.map((x) => {
      if (x.dataset.tache) return [`t:${x.dataset.tache}`, x];
      const base = `b:${x.tagName}.${x.className}:${x.textContent.replace(/\d+/g, "").slice(0, 60)}`;
      const n = (rangs.get(base) || 0) + 1;
      rangs.set(base, n);
      return [`${base}#${n}`, x];
    })
  );
}
const positions = (carte) => new Map([...carte].map(([k, x]) => [k, x.getBoundingClientRect()]));

function decrireFoyer(racine) {
  const a = document.activeElement;
  if (!a || a === document.body || !racine.contains(a)) return null;
  const li = a.closest("li[data-tache]");
  if (li) return { tache: li.dataset.tache, role: a.dataset.role || "case" };
  return a.id ? { id: a.id } : a.closest(".onglets") ? { onglet: true } : null;
}

const viser = (el) => el && el.focus({ preventScroll: true });
function rendreFoyer(racine, foyer, ordre) {
  if (!foyer) return;
  if (foyer.id) return viser(document.getElementById(foyer.id));
  if (foyer.onglet) return viser(racine.querySelector('.onglets [aria-pressed="true"]'));
  const presentes = lignes(racine).filter(affichee);
  const de = (id) => presentes.find((li) => li.dataset.tache === id);
  let li = foyer.quitte ? null : de(foyer.tache);
  let role = foyer.role;
  if (!li && foyer.imposer) return;
  if (!li) {
    // La ligne n'est plus là : le curseur passe à la case de la suivante, jamais à un bouton qui supprimerait au prochain Entrée.
    const suivante = ligneSuivante(ordre, foyer.tache, presentes.map((x) => x.dataset.tache).filter((x) => x !== foyer.tache));
    li = suivante ? de(suivante) : null;
    role = "case";
  }
  if (li) return viser(li.querySelector(`[data-role="${role}"]:not([disabled])`) || li.querySelector("input, button, a"));
  // Plus aucune ligne : l'onglet ouvert, sinon ce qui reste près des tâches (fiche d'un dossier : « tâches terminées », les rappels, le
  // formulaire d'ajout), sinon un titre. Le premier qui prend réellement le curseur : un élément masqué ne le prend pas.
  for (const choix of ['.onglets [aria-pressed="true"]', "details:has(.taches-liste) > summary", ".rappels-rapides button", ".tache-form button[type=submit]", "section:has(.taches-liste) h2", "h2", "h1"]) {
    for (const el of racine.querySelectorAll(choix)) {
      if (!affichee(el) || !el.getClientRects().length) continue;
      if (!el.matches("button, a, input, summary")) el.setAttribute("tabindex", "-1");
      viser(el);
      if (document.activeElement === el) return;
    }
  }
}

// Un redessin demandé par le routeur lui-même (relecture des données) : l'écran des tâches rend le curseur à la ligne où il était.
// Appelé pendant la construction du nouvel écran, quand l'ancien est encore en place.
export function garderFoyer(noeud) {
  const racine = document.getElementById("principal");
  if (!racine || !racine.querySelector(".tache-form, .taches-liste")) return noeud;
  const foyer = decrireFoyer(racine);
  const ordre = lignes(racine).filter(affichee).map((li) => li.dataset.tache);
  if (foyer) noeud.apresInsertion = () => rendreFoyer(racine, foyer, ordre);
  return noeud;
}

// Ce que le formulaire d'ajout reprend après le redessin (rien de tapé n'est perdu).
let reprises = new Map();
export const repriseDe = (id) => reprises.get(id);

// `acteur` : la ligne sur laquelle on vient d'agir, { id, role, quitte } (quitte : elle sort de sa liste ; imposer : le curseur y revient,
// même s'il était ailleurs, après « Annuler »).
// `ecran` : l'adresse au moment de l'action. Une réponse tardive (suppression refusée, « Annuler » après être parti) ne redessine que ce
// même écran ou un écran qui montre des tâches : ailleurs, redessiner effacerait une saisie en cours.
export function redessiner({ acteur = null, ecran = location.hash } = {}) {
  const racine = document.getElementById("principal");
  if (!racine) return;
  if (location.hash !== ecran && !racine.querySelector(".taches-liste, .tache-form")) return;
  const avant = sansMouvement() ? null : positions(blocs(racine));
  const ordre = lignes(racine).filter(affichee).map((li) => li.dataset.tache);
  let foyer = decrireFoyer(racine);
  const perdu = !document.activeElement || document.activeElement === document.body;
  if (acteur && (acteur.imposer || perdu || (foyer && foyer.tache === acteur.id))) foyer = { tache: acteur.id, role: acteur.role || "case", quitte: !!acteur.quitte, imposer: !!acteur.imposer };
  const ouverts = [...racine.querySelectorAll("details[open]")].filter((d) => d.querySelector(".taches-liste")).map((d) => d.closest("section")?.querySelector("h2")?.textContent || "");
  reprises = new Map([...racine.querySelectorAll(".tache-form")].map((f) => [f.id, Object.fromEntries([...f.querySelectorAll("input, select")].map((c) => [c.dataset.champ, c.value]))]));
  const apres = () => {
    for (const d of racine.querySelectorAll("details")) if (d.querySelector(".taches-liste") && ouverts.includes(d.closest("section")?.querySelector("h2")?.textContent || "")) d.open = true;
    rendreFoyer(racine, foyer, ordre);
    reprises = new Map();
    if (!avant) return;
    const carte = blocs(racine);
    const j = jetons();
    for (const m of deplacements(avant, positions(carte))) {
      const el = carte.get(m.cle);
      if (!el.animate) continue;
      el.animate(m.entre ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translate(${m.dx}px, ${m.dy}px)` }, { transform: "none" }], { duration: j.petit, easing: j.entree });
    }
  };
  // Appelé avant le prochain affichage : l'ancienne position et la nouvelle ne se voient jamais l'une après l'autre.
  const guet = new MutationObserver(() => {
    clearTimeout(abandon);
    guet.disconnect();
    apres();
  });
  const abandon = setTimeout(() => guet.disconnect(), 10000);
  guet.observe(racine, { childList: true });
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
