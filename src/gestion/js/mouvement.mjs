// Mouvement et états partagés (lot L12, 29.11.2026). Les durées et les courbes vivent dans :root de app.css (--duree-*, --courbe-*) :
// ce module ne porte aucune durée d'animation, il lit celle de l'élément et attend la fin réelle de la transition.
//
// - sortie(fond) : sortie d'une fenêtre, d'une feuille ou de la recherche, plus courte que l'entrée, retrait du DOM à la fin.
//   Un fond retiré d'un coup par un autre module (recherche d'app.mjs, visionneuse) est repris par un observateur et sort de même.
// - fond inerte et focus tenu dans la fenêtre du dessus (FI-03) : Tab et Maj+Tab bouclent.
// - enCours(bouton, promesse) : un seul état « en cours » pour les boutons qui écrivent (MV-05).
// - champs de fichier : zone de dépôt au style de l'outil (FI-15).
import { tr } from "./i18n.mjs";

const NAVIGATEUR = typeof window !== "undefined" && typeof document !== "undefined";
export const mouvementReduit = () => NAVIGATEUR && typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// Plus longue durée (durée + délai) de transition ou d'animation déclarée sur l'élément, en ms.
function dureeDeclaree(el) {
  const s = getComputedStyle(el);
  const ms = (v) => String(v || "0s").split(",").map((x) => (x.trim().endsWith("ms") ? parseFloat(x) : parseFloat(x) * 1000) || 0);
  const somme = (d, r) => Math.max(0, ...d.map((x, i) => x + (r[i % r.length] || 0)));
  return Math.max(somme(ms(s.transitionDuration), ms(s.transitionDelay)), somme(ms(s.animationDuration), ms(s.animationDelay)));
}

// Fin d'un mouvement : `transitionend` ou `animationend` sur l'élément lui-même, avec une garde de délai (durée lue + 80 ms) pour le cas
// où l'événement ne vient pas (onglet caché, élément sans transition, propriété déjà à sa valeur). Jamais un minuteur seul.
export function finDuMouvement(el) {
  return new Promise((fin) => {
    if (!el || !NAVIGATEUR || typeof getComputedStyle !== "function") return fin();
    const duree = dureeDeclaree(el);
    if (!duree) return fin();
    let fait = false;
    const finir = (e) => {
      if (fait || (e && e.target !== el)) return;
      fait = true;
      el.removeEventListener("transitionend", finir);
      el.removeEventListener("animationend", finir);
      clearTimeout(garde);
      fin();
    };
    el.addEventListener("transitionend", finir);
    el.addEventListener("animationend", finir);
    const garde = setTimeout(finir, duree + 80);
  });
}

// ---- Sortie des fenêtres ---------------------------------------------------------------------------------------------
// La fenêtre qui sort cesse aussitôt d'être une fenêtre pour le reste de l'application : classe `modal-fond` retirée (une recherche
// `.modal-fond` ne la trouve plus), identifiants mis de côté (un nouvel élément peut reprendre le même), fond inerte et caché aux
// lecteurs d'écran. Seule l'image continue, puis le nœud est retiré à la fin de la transition.
const CLASSES_FOND = { "modal-fond": "fond-sortant", "palette-fond": "palette-sortante" };
const enSortie = new WeakSet();
const boiteDe = (fond) => [...fond.children].find((c) => c.classList.contains("modal") || c.classList.contains("palette")) || fond.firstElementChild || fond;

const retirerDuDom = (el) => Element.prototype.remove.call(el);
export function sortie(fond, { immediat = false } = {}) {
  if (!fond || enSortie.has(fond)) return Promise.resolve();
  enSortie.add(fond);
  const boite = boiteDe(fond);
  // Sans moteur de rendu (DOM des tests, aucune durée de transition lisible) : retrait immédiat, comme avant le lot.
  const sansRendu = typeof getComputedStyle !== "function" || getComputedStyle(boite).transitionDuration === undefined;
  if (!NAVIGATEUR || immediat || fond.hidden || !fond.isConnected || sansRendu) {
    retirerDuDom(fond);
    majInertie();
    return Promise.resolve();
  }
  // Interruptible : l'entrée en cours (ou la feuille tirée au doigt) part de là où elle est, sans saut.
  const vue = getComputedStyle(boite);
  const depart = { transform: vue.transform, opacity: vue.opacity };
  boite.style.animation = "none";
  boite.style.transition = "none";
  boite.style.transform = depart.transform === "none" ? "" : depart.transform;
  boite.style.opacity = depart.opacity;
  fond.style.animation = "none";
  for (const [avant, apres] of Object.entries(CLASSES_FOND)) if (fond.classList.contains(avant)) (fond.classList.remove(avant), fond.classList.add(apres));
  for (const el of [fond, ...fond.querySelectorAll("[id]")]) if (el.id) (el.setAttribute("data-id-sortant", el.id), el.removeAttribute("id"));
  fond.inert = true;
  fond.setAttribute("aria-hidden", "true");
  boite.removeAttribute("aria-modal");
  void boite.offsetWidth; // l'état de départ est posé avant la transition
  boite.style.transition = "";
  boite.style.transform = "";
  boite.style.opacity = "";
  fond.classList.add("sort");
  majInertie();
  return Promise.all([finDuMouvement(fond), finDuMouvement(boite)]).then(() => retirerDuDom(fond));
}

// ---- Fond inerte et focus tenu (FI-03) -----------------------------------------------------------------------------------
// La fenêtre du dessus est la seule partie active de la page : tout le reste du <body> reçoit `inert` (marqué data-inerte-fenetre
// pour ne rendre que ce qu'on a posé), sauf la zone des messages, dont le bouton « Annuler » reste joignable.
const fondsOuverts = () => [...document.body.children].filter((f) => f.classList && f.classList.contains("modal-fond") && !f.hidden);
export function fenetreDuDessus() {
  const fonds = fondsOuverts();
  return fonds[fonds.length - 1] || null;
}
export function majInertie() {
  if (!NAVIGATEUR || !document.body) return;
  const dessus = fenetreDuDessus();
  for (const el of document.body.children) {
    // Les zones d'annonce posées sur <body> (arrivée d'un message WhatsApp, mise en route, « tirer ») restent lues (R389-03).
    const annonce = el.matches("[aria-live], [role=status], [role=alert]");
    const doit = Boolean(dessus) && el !== dessus && el.id !== "toasts" && !annonce && !el.classList.contains("fond-sortant");
    if (doit && !el.inert) (el.inert = true, el.setAttribute("data-inerte-fenetre", ""));
    else if (!doit && el.hasAttribute("data-inerte-fenetre")) (el.inert = false, el.removeAttribute("data-inerte-fenetre"));
  }
}
const FOCUSABLES = "a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1']), [contenteditable='true']";
const focusables = (racine) => [...racine.querySelectorAll(FOCUSABLES)].filter((el) => !el.closest("[inert], [hidden]") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
function tenirFocus(e) {
  if (e.key !== "Tab" || e.defaultPrevented) return;
  const dessus = fenetreDuDessus();
  if (!dessus) return;
  const liste = focusables(dessus);
  if (!liste.length) return e.preventDefault();
  const premier = liste[0];
  const dernier = liste[liste.length - 1];
  const actif = document.activeElement;
  const dedans = dessus.contains(actif);
  if (e.shiftKey && (actif === premier || !dedans)) (e.preventDefault(), dernier.focus());
  else if (!e.shiftKey && (actif === dernier || !dedans)) (e.preventDefault(), premier.focus());
}

// Fonds ajoutés ou retirés par n'importe quel module (recherche d'app.mjs, visionneuse, fenêtres de ui.mjs) : chaque fond reçoit à son
// arrivée sa propre méthode remove(), qui lance la sortie. Elle agit tout de suite, avant la suite du code qui ferme : l'inertie est
// levée avant que ce code rende le focus à l'élément d'origine. Un fond retiré autrement (parent vidé) recalcule seulement l'inertie.
function preparerFond(n) {
  if (n.nodeType !== 1 || !n.classList.contains("modal-fond") || Object.prototype.hasOwnProperty.call(n, "remove")) return;
  Object.defineProperty(n, "remove", { configurable: true, value: () => sortie(n) });
}
function observerFonds() {
  for (const n of document.body.children) preparerFond(n);
  const obs = new MutationObserver((lots) => {
    let change = false;
    for (const lot of lots) {
      for (const n of lot.addedNodes) if (n.nodeType === 1 && n.classList.contains("modal-fond")) (preparerFond(n), (change = true));
      for (const n of lot.removedNodes) if (n.nodeType === 1 && (n.classList.contains("modal-fond") || n.classList.contains("fond-sortant"))) change = true;
    }
    if (change) majInertie();
  });
  obs.observe(document.body, { childList: true });
}

// ---- État « en cours » d'un bouton (MV-05) -------------------------------------------------------------------------------
// Tout de suite : aria-busy, aria-disabled, largeur figée, clics et envois suivants refusés. Après 200 ms : la pastille tournante,
// gardée 400 ms au moins une fois montrée (pas de clignotement). Le libellé reste, la pastille a sa propre place. `disabled` n'est pas touché : un écran qui le
// gère lui-même (paiement, fusion) garde la main, et le focus ne saute pas.
const DELAI_PASTILLE = 200;
const PASTILLE_MIN = 400;
const PLACE_PASTILLE = 16;
// Au-delà d'une minute (R389-10), le bouton reste occupé (un second envoi reste impossible) et un message dit que l'écriture continue.
const LONG = 60000;
let quandLong = () => {};
export function surEnregistrementLong(fn) {
  quandLong = fn;
}
export function enCours(bouton, travail) {
  const promesse = Promise.resolve(typeof travail === "function" ? travail() : travail);
  if (!bouton || !NAVIGATEUR || bouton.getAttribute("aria-busy") === "true") return promesse;
  // La pastille a sa place (R389-02) : 16 px ajoutés au remplissage de droite et à la largeur, une seule fois au clic ; le libellé
  // ne bouge plus ensuite et la pastille ne le recouvre jamais.
  const largeur = bouton.getBoundingClientRect().width;
  const ancienMin = bouton.style.minWidth;
  const ancienPad = bouton.style.paddingRight;
  const pad = parseFloat(getComputedStyle(bouton).paddingRight) || 0;
  if (largeur) bouton.style.minWidth = `${largeur + PLACE_PASTILLE}px`;
  bouton.style.paddingRight = `${pad + PLACE_PASTILLE}px`;
  bouton.setAttribute("aria-busy", "true");
  const avaitDisabled = bouton.getAttribute("aria-disabled");
  bouton.setAttribute("aria-disabled", "true");
  let montree = 0;
  const minuterie = setTimeout(() => ((montree = performance.now()), bouton.classList.add("en-cours")), DELAI_PASTILLE);
  let fini = false;
  const finir = () => {
    if (fini) return;
    fini = true;
    clearTimeout(minuterie);
    clearTimeout(long);
    const reste = montree ? Math.max(0, PASTILLE_MIN - (performance.now() - montree)) : 0;
    const rendre = () => {
      bouton.classList.remove("en-cours");
      bouton.removeAttribute("aria-busy");
      if (avaitDisabled === null) bouton.removeAttribute("aria-disabled");
      else bouton.setAttribute("aria-disabled", avaitDisabled);
      bouton.style.minWidth = ancienMin;
      bouton.style.paddingRight = ancienPad;
    };
    if (reste) setTimeout(rendre, reste);
    else rendre();
  };
  const long = setTimeout(() => quandLong(bouton), LONG);
  // La promesse rendue est celle qui suit la fin : une erreur reste signalée une seule fois (unhandledrejection d'app.mjs) si personne
  // ne l'attend, et l'appelant qui l'attend la reçoit.
  return promesse.finally(finir);
}
// Un bouton occupé ne reçoit ni clic ni envoi de formulaire (double clic, Entrée répétée).
function refuserOccupe(e) {
  const occupe = e.type === "submit" ? e.target.querySelector && e.target.querySelector("[type=submit][aria-busy='true'], button:not([type])[aria-busy='true']") : e.target.closest && e.target.closest("[aria-busy='true']");
  if (!occupe || (e.type === "click" && !occupe.matches("button, .bouton, [role=button]"))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
// Boutons qui reçoivent l'état sans rien changer à leur écran : leur gestionnaire de clic rend une promesse (écriture, envoi).
// Exclus : liens, icônes, onglets, puces, et les écrans WhatsApp et Assistant, qui ont leurs propres états (PR 371 et 372).
// Une fenêtre ouverte depuis WhatsApp ou l'Assistant vit hors de leur racine : toute classe wa-… ou agent-… parmi les ancêtres l'exclut.
const DE_WA_OU_AGENT = /(^|\s)(wa|agent)(-|\s|$)/;
export function horsAttente(el) {
  for (let x = el; x && x.nodeType === 1; x = x.parentElement) if (x.hasAttribute("data-sans-attente") || DE_WA_OU_AGENT.test(typeof x.className === "string" ? x.className : "")) return true;
  return false;
}
export function boutonQuiEcrit(el) {
  return Boolean(el && el.matches && el.matches(".principal, .secondaire, .danger") && !el.matches(".lien, .bouton-icone, .puce, [role=tab]") && !horsAttente(el));
}

// ---- Champ de fichier (FI-15) ------------------------------------------------------------------------------------------------
// Un champ de fichier visible devient une zone de dépôt : on glisse un fichier ou on choisit, au clavier (le champ garde le focus),
// avec les formats et le poids admis, le nom et le poids du fichier choisi, une erreur de type ou de poids dite dans la zone.
// Le champ d'origine reste dans la page : son gestionnaire `change` reçoit le fichier comme avant. Les champs cachés (WhatsApp,
// Assistant, brochure) ont leur propre bouton et ne changent pas.
const MO = 1024 * 1024;
export function poidsTexte(octets) {
  const n = octets < MO ? Math.max(1, Math.round(octets / 1024)) : Math.round((octets / MO) * 10) / 10;
  return octets < MO ? tr("{n} Ko", { n }) : tr("{n} Mo", { n: String(n) });
}
// Formats lisibles tirés de `accept`.
const TYPES_LISIBLES = { "text/tab-separated-values": "TSV", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX", "image/jpeg": "JPG" };
export function formatsTexte(accept) {
  if (!accept) return tr("Tous les fichiers");
  // Un type MIME ne se montre jamais tel quel : « text/csv » est un CSV, le long type d'Excel un XLSX.
  const nom = (x) => TYPES_LISIBLES[x] || (x.includes("/") ? x.split("/").pop() : x.replace(/^\./, "")).toUpperCase();
  const noms = accept.split(",").map((x) => x.trim()).filter(Boolean).map((x) => (x === "image/*" ? tr("images (PNG, JPG, SVG…)") : nom(x)));
  return [...new Set(noms)].join(", ");
}
// Le fichier passe-t-il `accept` et le poids maximal ? Rend null ou le message d'erreur.
export function refusFichier(f, { accept = "", max = 0 } = {}) {
  const motifs = accept.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const nom = (f.name || "").toLowerCase();
  const type = (f.type || "").toLowerCase();
  const ok = !motifs.length || motifs.some((m) => (m.startsWith(".") ? nom.endsWith(m) : m.endsWith("/*") ? type.startsWith(m.slice(0, -1)) : type === m));
  if (!ok) return tr("« {nom} » n'est pas d'un format admis ({formats}).", { nom: f.name, formats: formatsTexte(accept) });
  if (max && f.size > max) return tr("« {nom} » pèse {poids} : {max} au plus.", { nom: f.name, poids: poidsTexte(f.size), max: poidsTexte(max) });
  return null;
}
// Poids maximal d'un champ : data-poids-max (octets) s'il est posé, sinon 5 Mo pour une image (limite de chargerImage).
const poidsMax = (input) => Number(input.dataset.poidsMax) || (/(^|,)\s*image\/\*/.test(input.accept || "") ? 5 * MO : 0);

export function habillerFichier(input) {
  if (!input || input.closest(".depot, .import-depot") || input.hidden || input.classList.contains("visuellement-cache") || input.tabIndex < 0) return null;
  const max = poidsMax(input);
  const plusieurs = input.multiple;
  const consigne = [formatsTexte(input.accept), max ? tr("{max} au plus", { max: poidsTexte(max) }) : null].filter(Boolean).join(" · ");
  const etat = document.createElement("p");
  etat.className = "depot-etat";
  etat.setAttribute("aria-live", "polite");
  const erreur = document.createElement("p");
  erreur.className = "depot-erreur";
  erreur.setAttribute("role", "alert");
  erreur.hidden = true;
  const zone = document.createElement("div");
  zone.className = "depot";
  const texte = document.createElement("span");
  texte.className = "depot-texte";
  const fort = document.createElement("strong");
  fort.textContent = plusieurs ? tr("Glissez des fichiers ici") : tr("Glissez un fichier ici");
  const ou = document.createElement("span");
  ou.textContent = plusieurs ? tr("ou choisissez-les") : tr("ou choisissez-le");
  const petit = document.createElement("small");
  petit.textContent = consigne;
  texte.append(fort, " ", ou, petit);
  const retirer = document.createElement("button");
  retirer.type = "button";
  retirer.className = "lien depot-retirer";
  retirer.textContent = tr("Retirer");
  retirer.hidden = true;
  input.parentNode.insertBefore(zone, input);
  zone.append(input, texte);
  zone.after(etat, retirer, erreur);
  if (!input.id) input.id = `f${Math.random().toString(36).slice(2, 8)}`;
  const lier = [input.getAttribute("aria-describedby"), `${input.id}-consigne`].filter(Boolean).join(" ");
  petit.id = `${input.id}-consigne`;
  input.setAttribute("aria-describedby", lier);
  const dire = (fichiers) => {
    etat.textContent = fichiers.length ? fichiers.map((f) => `${f.name} · ${poidsTexte(f.size)}`).join(", ") : "";
    retirer.hidden = !input.files || !input.files.length;
  };
  const refuser = (message) => ((erreur.textContent = message), (erreur.hidden = !message), zone.classList.toggle("refuse", Boolean(message)));
  // Avant le gestionnaire de l'écran (phase de capture sur la zone) : un fichier refusé ne lui parvient pas.
  zone.addEventListener(
    "change",
    (e) => {
      if (e.target !== input) return;
      const fichiers = [...(input.files || [])];
      const motif = fichiers.map((f) => refusFichier(f, { accept: input.accept, max })).find(Boolean);
      if (motif) {
        e.stopPropagation();
        input.value = "";
        refuser(motif);
        dire([]);
        return;
      }
      refuser("");
      dire(fichiers);
      // L'écran vide souvent le champ après lecture : le bouton Retirer suit l'état réel du champ.
      setTimeout(() => (retirer.hidden = !input.files || !input.files.length), 0);
    },
    true
  );
  retirer.addEventListener("click", () => {
    input.value = "";
    dire([]);
    refuser("");
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.focus();
  });
  // Contour de focus sur la zone (le champ, invisible, le reçoit) : clavier seulement, comme :focus-visible partout ailleurs.
  input.addEventListener("focus", () => zone.classList.toggle("focus", input.matches(":focus-visible")));
  input.addEventListener("blur", () => zone.classList.remove("focus"));
  let profondeur = 0;
  zone.addEventListener("dragenter", (e) => (e.preventDefault(), profondeur++, zone.classList.add("survol")));
  zone.addEventListener("dragover", (e) => e.preventDefault());
  zone.addEventListener("dragleave", () => (profondeur = Math.max(0, profondeur - 1)) || zone.classList.remove("survol"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    profondeur = 0;
    zone.classList.remove("survol");
    if (input.disabled) return;
    const dt = e.dataTransfer;
    if (!dt || !dt.files || !dt.files.length) return;
    if (!plusieurs && dt.files.length > 1) return refuser(tr("Un seul fichier à la fois."));
    try {
      input.files = dt.files;
    } catch {
      return refuser(tr("Ce navigateur ne prend pas le dépôt : choisissez le fichier."));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return zone;
}
function habillerTout(racine) {
  if (racine.nodeType !== 1) return;
  if (racine.matches(BARRES_SECTIONS)) menuSections(racine);
  for (const b of racine.querySelectorAll(BARRES_SECTIONS)) menuSections(b);
  if (racine.matches("input[type=file]")) habillerFichier(racine);
  for (const i of racine.querySelectorAll("input[type=file]")) habillerFichier(i);
}

// ---- Menu des sections (FI-07) -----------------------------------------------------------------------------------------------
// Sous 900 px, une barre d'onglets de sections (Réglages, Statistiques) montrait 3 onglets sur 10 : une liste déroulante la remplace,
// qui suit l'onglet choisi et en clique un. Au-dessus de 900 px la barre reste, ses onglets passent à la ligne (app.css).
const BARRES_SECTIONS = ".sous-onglets, .st-nav";
function menuSections(barre) {
  if (barre.classList.contains("a-menu-sections")) return;
  const elements = () => [...barre.querySelectorAll("button[data-cle], a.st-onglet")];
  if (elements().length < 3) return;
  barre.classList.add("a-menu-sections");
  const choix = document.createElement("select");
  choix.setAttribute("aria-label", tr("Section"));
  const remplir = () => {
    const els = elements();
    // Un onglet caché n'a pas d'option (Safari iOS montre une option hidden, R389-09) ; la valeur garde l'index de l'onglet.
    const options = els.flatMap((el, i) => (el.hidden ? [] : [new Option(el.textContent.trim(), String(i))]));
    choix.replaceChildren(...options);
    const actif = els.findIndex((el) => el.getAttribute("aria-pressed") === "true" || el.hasAttribute("aria-current"));
    if (actif >= 0) choix.value = String(actif);
  };
  choix.addEventListener("change", () => {
    const el = elements()[Number(choix.value)];
    if (el) el.click();
  });
  new MutationObserver(remplir).observe(barre, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-pressed", "aria-current", "hidden"] });
  const cadre = document.createElement("div");
  cadre.className = "menu-sections-cadre";
  cadre.append(choix);
  barre.before(cadre);
  remplir();
}

// ---- Démarrage -------------------------------------------------------------------------------------------------------------
if (NAVIGATEUR && typeof MutationObserver === "function" && document.addEventListener) {
  const demarrer = () => {
    observerFonds();
    majInertie();
    habillerTout(document.body);
    new MutationObserver((lots) => {
      for (const lot of lots) for (const n of lot.addedNodes) if (n.nodeType === 1 && (n.matches(`input[type=file], ${BARRES_SECTIONS}`) || n.querySelector(`input[type=file], ${BARRES_SECTIONS}`))) habillerTout(n);
    }).observe(document.body, { childList: true, subtree: true });
  };
  document.addEventListener("keydown", tenirFocus);
  // Clic sur le fond d'une fenêtre (R389-07) : le navigateur ne déplace pas le focus vers <body> ; la fermeture le rend au déclencheur.
  document.addEventListener("mousedown", (e) => e.target && e.target.classList && e.target.classList.contains("modal-fond") && e.preventDefault(), true);
  document.addEventListener("click", refuserOccupe, true);
  document.addEventListener("submit", refuserOccupe, true);
  if (document.body) demarrer();
  else document.addEventListener("DOMContentLoaded", demarrer, { once: true });
}
