// Bandeau de l'abonnement (lot V6) en haut de l'outil d'une agence : fin d'essai, échéance, délai de grâce, lecture seule. Le texte et le moment
// viennent d'abonnement-calc.mjs, la réponse de mon_abonnement() (migration 252). Relu à l'ouverture, toutes les 30 minutes et au retour sur
// l'onglet. Rien chez l'organisation éditrice ni sur une base sans la migration.
import { etat } from "../etat.mjs";
import { h, icone } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { lireAbonnement, bandeauAbonnement as bandeau } from "../abonnement-calc.mjs";

const CLE = "gestion-abonnement-masque";
const noeud = h("div", { class: "bandeau-abonnement", role: "status", hidden: true });
let minuterie = null;
const masque = () => {
  try {
    return localStorage.getItem(CLE) || "";
  } catch {
    return "";
  }
};

export function feuilleAbonnement() {
  if (document.getElementById("feuille-abonnement")) return;
  document.head.append(h("link", { id: "feuille-abonnement", rel: "stylesheet", href: new URL("css/abonnement.css", document.baseURI).href }));
}
export const phrase = ({ cle, valeurs = {} }) => tr(cle, { ...valeurs, date: valeurs.date ? formatDate(valeurs.date) : "", quand: valeurs.quand ? tr(valeurs.quand) : "" });

export async function rafraichirAbonnement() {
  let A = null;
  try {
    A = etat.session && etat.store.monAbonnement ? lireAbonnement(await etat.store.monAbonnement()) : null;
  } catch {
    // Réseau coupé : le bandeau déjà affiché reste, la base refuse de toute façon ce qui est fermé.
    return etat.abonnement || null;
  }
  // Passée en suspendue pendant que l'outil est ouvert : on recharge, l'écran d'explication s'affiche.
  if (A && !A.ouverte && etat.abonnement && etat.abonnement.ouverte) return void location.reload();
  etat.abonnement = A;
  const b = bandeau(A);
  if (!b || (b.masquable && masque() === b.niveau)) return void (noeud.hidden = true) || A;
  feuilleAbonnement();
  noeud.className = `bandeau-abonnement ${b.ton}`;
  noeud.replaceChildren(
    h("p", null, phrase(b)),
    A.administre ? h("a", { class: "bouton secondaire", href: "#/abonnement" }, tr("Voir l'abonnement")) : "",
    b.masquable
      ? h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Masquer ce message"), onclick: () => { try { localStorage.setItem(CLE, b.niveau); } catch { /* stockage refusé : masqué jusqu'au prochain chargement */ } noeud.hidden = true; } }, icone("fermer", 18))
      : ""
  );
  noeud.hidden = false;
  return A;
}

export function bandeauAbonnement() {
  rafraichirAbonnement();
  if (!minuterie) {
    minuterie = setInterval(rafraichirAbonnement, 30 * 60 * 1000);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && rafraichirAbonnement());
  }
  return noeud;
}
