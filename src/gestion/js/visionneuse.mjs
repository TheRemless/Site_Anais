// Une photo en grand, par-dessus l'écran (23.11.2026). Remplace l'onglet ouvert pour chaque photo : sur iPhone (Gestion en application), un
// onglet de Safari s'ouvrait par-dessus et le retour à la conversation se perdait. Fond sombre, photo entière, bouton Fermer de 44 px,
// Échap, un toucher sur le fond ou le bouton retour du téléphone referment. La conversation derrière ne bouge pas.
// WA-13 (29.11.2026) : avec `liste` (les photos de la conversation) et `index`, précédente et suivante (boutons, flèches du clavier,
// balayage), compteur « 3 sur 18 », Télécharger, zoom (double clic, pincement sur téléphone). Sans liste : une photo, comme avant.
// liste : [{ alt, nom, lien: async () => url, telecharger: async () => url }]
import { h, icone } from "./ui.mjs";
import { tr } from "./i18n.mjs";
import { photoFermeeAuRetour } from "./fenetres-historique-calc.mjs";

let ouverte = null;

export function ouvrirVisionneuse({ src, alt = "", original = null, ferme: apres = null, liste = null, index = 0 }) {
  // Une seule photo à la fois : un second toucher (lien encore en chargement) ne rouvre rien. Fermer puis rouvrir mêlerait le retour
  // d'historique de la première à la seconde, qui se refermerait aussitôt.
  if (ouverte) return ouverte;
  const precedent = document.activeElement;
  // La classe de la fenêtre ouverte bloque le défilement de la page (et un redessin pendant que la photo est ouverte, ecranLibre).
  const ajouteClasse = !document.documentElement.classList.contains("modal-ouverte");
  const fermerBouton = h("button", { class: "visionneuse-fermer", type: "button", "aria-label": tr("Fermer"), onclick: () => fermer() }, icone("fermer", 24));
  const image = h("img", { class: "visionneuse-image", src, alt });
  const plusieurs = Array.isArray(liste) && liste.length > 1;
  let i = plusieurs ? Math.max(0, Math.min(liste.length - 1, Number(index) || 0)) : 0;
  const compteur = h("span", { class: "visionneuse-compteur", "aria-live": "polite" });
  const telecharger = h("a", { class: "visionneuse-telecharger", hidden: true, download: "" }, icone("telecharger", 20), h("span", null, tr("Télécharger")));
  const precedenteB = h("button", { class: "visionneuse-nav precedente", type: "button", "aria-label": tr("Photo précédente"), onclick: () => aller(-1) }, icone("chevron-gauche", 28));
  const suivanteB = h("button", { class: "visionneuse-nav suivante", type: "button", "aria-label": tr("Photo suivante"), onclick: () => aller(1) }, icone("chevron-droite", 28));
  const cadre = h("div", { class: "visionneuse-cadre" }, image);
  const fond = h(
    "div",
    { class: `modal-fond visionneuse${plusieurs ? " plusieurs" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": alt || tr("Photo"), onclick: (e) => (e.target === fond || e.target === cadre) && fermer() },
    h("div", { class: "visionneuse-barre" }, original ? h("a", { class: "visionneuse-original", href: original, target: "_blank", rel: "noopener" }, tr("Ouvrir l'original")) : h("span"), h("span", { class: "visionneuse-outils" }, compteur, telecharger, fermerBouton)),
    cadre,
    ...(plusieurs ? [precedenteB, suivanteB] : [])
  );
  // La photo affichée : lien demandé à la volée (court, signé), compteur, boutons aux bornes, Télécharger.
  let tour = 0;
  async function montrer() {
    const moi = ++tour;
    image.classList.remove("zoom");
    if (!plusieurs) return;
    const item = liste[i];
    compteur.textContent = tr("{n} sur {total}", { n: i + 1, total: liste.length });
    precedenteB.disabled = i === 0;
    suivanteB.disabled = i === liste.length - 1;
    image.alt = item.alt || "";
    fond.setAttribute("aria-label", item.alt || tr("Photo"));
    telecharger.hidden = true;
    const lien = item.lien ? await item.lien().catch(() => null) : null;
    if (moi !== tour || ouverte !== api) return;
    if (lien) image.src = lien;
    else (image.removeAttribute("src"), (image.alt = tr("Photo indisponible")));
    const t = item.telecharger ? await item.telecharger().catch(() => null) : lien;
    if (moi !== tour || !t) return;
    telecharger.href = t;
    telecharger.setAttribute("download", item.nom || "photo");
    telecharger.hidden = false;
  }
  function aller(pas) {
    if (!plusieurs) return;
    const j = i + pas;
    if (j < 0 || j >= liste.length) return;
    i = j;
    void montrer();
  }
  // Une photo seule : Télécharger sur son propre lien.
  if (!plusieurs && src) {
    telecharger.href = src;
    telecharger.hidden = !/^(https:|blob:|data:)/.test(src);
  }
  // Double clic (ordinateur) : zoom ×2 centré sur le point cliqué, le cadre défile ; un autre double clic revient. Le pincement du téléphone
  // reste celui du navigateur (touch-action: pinch-zoom).
  image.addEventListener("dblclick", (e) => {
    const r = image.getBoundingClientRect();
    image.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
    image.classList.toggle("zoom");
  });
  // Balayage horizontal d'au moins 50 px, plus horizontal que vertical, sans zoom ni pincement en cours.
  let depart = null;
  cadre.addEventListener("pointerdown", (e) => (depart = e.isPrimary && !image.classList.contains("zoom") ? { x: e.clientX, y: e.clientY } : null));
  cadre.addEventListener("pointercancel", () => (depart = null));
  cadre.addEventListener("pointerup", (e) => {
    if (!depart) return;
    const dx = e.clientX - depart.x;
    const dy = e.clientY - depart.y;
    depart = null;
    const zoomPage = window.visualViewport && window.visualViewport.scale > 1.01;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && !zoomPage) aller(dx < 0 ? 1 : -1);
  });
  const surTouche = (e) => {
    // Échap ferme la photo seulement : la fenêtre du dessous (écoute en phase de bouillonnement) ne la reçoit pas (relecture de la PR 363).
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), fermer());
    if (plusieurs && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return void (e.preventDefault(), e.stopPropagation(), aller(e.key === "ArrowRight" ? 1 : -1));
    // Le focus reste dans la fenêtre.
    if (e.key === "Tab") {
      const f = [...fond.querySelectorAll("a:not([hidden]), button:not(:disabled)")];
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  };
  // Le bouton retour (Android, geste du bord) ferme la photo au lieu de quitter la conversation : une entrée d'historique sans changer
  // l'adresse. Fermée autrement, l'entrée est retirée.
  // Une fenêtre ouverte par-dessus la photo se ferme d'abord : la photo ne se ferme que sur un retour sous sa propre entrée.
  let parRetour = false;
  let entreePhoto = null;
  const surRetour = (e) => {
    if (!photoFermeeAuRetour(entreePhoto, e.state)) return;
    parRetour = true;
    fermer();
  };
  function fermer() {
    if (ouverte !== api) return;
    ouverte = null;
    fond.remove();
    document.removeEventListener("keydown", surTouche, true);
    window.removeEventListener("popstate", surRetour);
    if (ajouteClasse && !document.querySelector(".modal-fond")) document.documentElement.classList.remove("modal-ouverte");
    if (!parRetour && history.state && history.state.visionneuse) history.back();
    if (precedent && precedent.focus && document.contains(precedent)) precedent.focus({ preventScroll: true });
    if (apres) apres();
  }
  const api = { fermer };
  ouverte = api;
  document.body.append(fond);
  document.documentElement.classList.add("modal-ouverte");
  document.addEventListener("keydown", surTouche, true);
  try {
    // Posée sur l'entrée d'une fenêtre fermée (fantôme), l'entrée de la photo n'en est pas un : la fermer ne quitte pas l'écran.
    const { fantome, ...dessous } = history.state || {};
    history.pushState({ ...dessous, visionneuse: true }, "");
    entreePhoto = history.state;
    window.addEventListener("popstate", surRetour);
  } catch {
    // historique refusé (rare) : Fermer et Échap suffisent
  }
  void montrer();
  fermerBouton.focus({ preventScroll: true });
  return api;
}
