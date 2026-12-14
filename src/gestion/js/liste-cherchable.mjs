// Choix avec recherche, posé sur toute liste déroulante longue de l'outil (partenaires, tarifs, pays, trajets…), présente ou future.
// La liste d'origine reste dans la page : le code continue de lire et d'écrire sa valeur et d'écouter son « change ». Seule la façon
// de choisir change. `data-natif` sur une liste la laisse comme avant ; `data-memoire="partenaire"` propose les derniers choix.
import { aRechercher, aAfficher, ajouterRecent } from "./liste-cherchable-calc.mjs";
import { tr, pluriel, N_ } from "./i18n.mjs";

const decorees = new WeakMap(); // select → { bouton, texte }
let ouvert = null; // le panneau ouvert : { select, fermer }
let suite = 0;
// Ce qu'on sait d'un choix au-delà de son texte (le type et la zone d'un partenaire) : { detail, mots, memoire } ou null.
let aide = () => null;
export const reglerAidesDesListes = (fn) => (aide = fn);

const optionsDe = (select) =>
  [...select.options].filter((o) => !o.hidden).map((o) => {
    const plus = (o.value && aide(o.value)) || {};
    return {
      valeur: o.value,
      texte: o.textContent.trim(),
      groupe: o.parentElement && o.parentElement.tagName === "OPTGROUP" ? o.parentElement.label : "",
      detail: plus.detail || "",
      mots: [o.getAttribute("data-mots"), plus.mots].filter(Boolean).join(" "),
      memoire: plus.memoire || "",
      inactif: o.disabled || !!(o.parentElement && o.parentElement.disabled),
    };
  });

const cleMemoire = (select) => {
  const nom = select.getAttribute("data-memoire") || (optionsDe(select).find((o) => o.memoire) || {}).memoire;
  return nom ? `gestion-liste-recents:${nom}` : null;
};
function lireRecents(select) {
  const cle = cleMemoire(select);
  if (!cle) return [];
  try {
    const l = JSON.parse(localStorage.getItem(cle) || "[]");
    return Array.isArray(l) ? l.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}
function noterRecent(select, valeur) {
  const cle = cleMemoire(select);
  if (!cle) return;
  try {
    localStorage.setItem(cle, JSON.stringify(ajouterRecent(lireRecents(select), valeur)));
  } catch {
    // stockage refusé : pas de derniers choix, rien d'autre ne change
  }
}

function el(tag, attrs = {}, texte = null) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? "" : v);
  if (texte !== null) n.textContent = texte;
  return n;
}

function rafraichir(select) {
  const eligible = !select.multiple && !(select.size > 1) && !select.hasAttribute("data-natif") && aRechercher(optionsDe(select));
  let d = decorees.get(select);
  if (!eligible) {
    if (d) retirer(select);
    return;
  }
  if (!d) d = decorer(select);
  // La liste a pu être déplacée : son bouton la suit.
  if (select.parentNode && d.bouton.previousSibling !== select) select.after(d.bouton);
  const choisie = select.options[select.selectedIndex];
  const texte = choisie ? choisie.textContent.trim() : "";
  if (d.texte.textContent !== texte) d.texte.textContent = texte;
  d.bouton.disabled = select.disabled;
  d.bouton.hidden = select.hidden;
  d.bouton.classList.toggle("vide", !select.value);
  const invalide = select.getAttribute("aria-invalid");
  if (invalide) d.bouton.setAttribute("aria-invalid", invalide);
  else d.bouton.removeAttribute("aria-invalid");
}

function retirer(select) {
  const d = decorees.get(select);
  if (!d) return;
  if (ouvert && ouvert.select === select) ouvert.fermer(false);
  d.bouton.remove();
  d.poser();
  select.classList.remove("liste-native");
  select.removeAttribute("tabindex");
  decorees.delete(select);
}

function chargerFeuille() {
  if (document.querySelector('link[data-feuille="liste-cherchable"]')) return;
  const href = new URL("css/liste-cherchable.css", document.baseURI || "http://localhost/gestion/").href;
  document.head.append(el("link", { rel: "stylesheet", "data-feuille": "liste-cherchable", href }));
}

function decorer(select) {
  chargerFeuille();
  const texte = el("span", { class: "liste-bouton-texte" });
  const bouton = el("button", { type: "button", class: "liste-bouton", "aria-haspopup": "listbox", "aria-expanded": "false" });
  if (!bouton.id) bouton.id = `liste-bouton-${++suite}`;
  bouton.append(texte);
  const etiquette = select.labels && select.labels[0];
  if (etiquette) {
    if (!etiquette.id) etiquette.id = `liste-etiquette-${++suite}`;
    bouton.setAttribute("aria-labelledby", `${etiquette.id} ${bouton.id}`);
    // Toucher l'intitulé ne doit pas ouvrir la liste du téléphone derrière le bouton.
    if (!etiquette.dataset.liste) {
      etiquette.dataset.liste = "1";
      etiquette.addEventListener("click", (e) => {
        if (!decorees.has(select) || (e.target.closest && e.target.closest("button"))) return;
        e.preventDefault();
        decorees.get(select).bouton.focus();
      });
    }
  } else if (select.getAttribute("aria-label")) bouton.setAttribute("aria-label", select.getAttribute("aria-label"));

  // Une valeur posée par le code (select.value = …) ne change rien dans la page : on l'entend ici pour que le bouton la montre.
  const proto = Object.getPrototypeOf(select);
  const posees = [];
  for (const nom of ["value", "selectedIndex"]) {
    const desc = Object.getOwnPropertyDescriptor(proto, nom);
    if (!desc || !desc.set) continue;
    Object.defineProperty(select, nom, { configurable: true, get: () => desc.get.call(select), set: (v) => (desc.set.call(select, v), rafraichir(select)) });
    posees.push(nom);
  }
  const poser = () => posees.forEach((n) => delete select[n]);

  select.classList.add("liste-native");
  select.setAttribute("tabindex", "-1");
  const d = { bouton, texte, poser };
  decorees.set(select, d);
  select.after(bouton);
  bouton.addEventListener("click", (e) => (e.preventDefault(), ouvert && ouvert.select === select ? ouvert.fermer() : ouvrir(select, bouton)));
  bouton.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), ouvrir(select, bouton));
  });
  if (!select.dataset.suivie) {
    select.dataset.suivie = "1";
    select.addEventListener("change", () => decorees.has(select) && rafraichir(select));
    select.addEventListener("focus", () => decorees.get(select)?.bouton.focus());
    select.addEventListener("valeur-posee", () => decorees.has(select) && rafraichir(select));
    select.form?.addEventListener("reset", () => setTimeout(() => decorees.has(select) && rafraichir(select)));
  }
  return d;
}

function choisir(select, valeur) {
  if (select.value === valeur) return;
  select.value = valeur;
  noterRecent(select, valeur);
  // « choixPersonne » : la fenêtre ouverte compte ce choix comme une saisie de la personne, à ne pas perdre sans demander.
  for (const type of ["input", "change"]) {
    const e = new Event(type, { bubbles: true });
    e.choixPersonne = true;
    select.dispatchEvent(e);
  }
}

function ouvrir(select, bouton) {
  if (select.disabled) return;
  if (ouvert) ouvert.fermer(false);
  const n = ++suite;
  const feuille = matchMedia("(max-width: 760px)").matches;
  const titre = (select.labels && select.labels[0] && select.labels[0].textContent.trim()) || select.getAttribute("aria-label") || tr("Choisir");
  const fond = el("div", { class: `liste-fond${feuille ? " feuille" : ""}` });
  const boite = el("div", { class: "liste-panneau", role: "dialog", "aria-label": titre });
  const champ = el("input", { type: "search", class: "liste-recherche", role: "combobox", "aria-expanded": "true", "aria-controls": `liste-choix-${n}`, "aria-autocomplete": "list", "aria-label": tr("Chercher"), placeholder: tr("Chercher…"), autocomplete: "off", enterkeyhint: "done" });
  const liste = el("ul", { id: `liste-choix-${n}`, class: "liste-choix", role: "listbox", "aria-label": titre });
  const compte = el("p", { class: "liste-compte", "aria-live": "polite" });
  const tete = el("div", { class: "liste-tete" });
  if (feuille) {
    const h = el("strong", {}, titre);
    const x = el("button", { type: "button", class: "lien liste-fermer" }, tr("Fermer"));
    x.addEventListener("click", () => fermer());
    tete.append(h, x);
    boite.append(tete);
  }
  boite.append(champ, liste, compte);
  fond.append(boite);

  let visibles = [];
  let actif = -1;
  const marquer = () => {
    visibles.forEach((v, i) => v.li.classList.toggle("actif", i === actif));
    if (visibles[actif]) {
      visibles[actif].li.scrollIntoView({ block: "nearest" });
      champ.setAttribute("aria-activedescendant", visibles[actif].li.id);
    } else champ.removeAttribute("aria-activedescendant");
  };
  const dessiner = () => {
    const options = optionsDe(select);
    const r = aAfficher(options, champ.value, lireRecents(select));
    const valeur = select.value;
    visibles = [];
    liste.replaceChildren();
    let groupe = null;
    const titreGroupe = (t) => liste.append(el("li", { class: "liste-groupe", role: "presentation" }, t));
    const ligne = (o) => {
      const li = el("li", { id: `liste-o-${n}-${visibles.length}`, role: "option", "aria-selected": o.valeur === valeur ? "true" : "false", "aria-disabled": o.inactif ? "true" : null });
      li.append(el("span", {}, o.texte || "—"));
      if (o.detail) li.append(el("small", {}, o.detail));
      if (!o.inactif) li.addEventListener("click", () => (fermer(), choisir(select, o.valeur)));
      liste.append(li);
      if (!o.inactif) visibles.push({ li, o });
    };
    if (r.recents.length) {
      titreGroupe(tr("Derniers choix"));
      r.recents.forEach(ligne);
      titreGroupe(tr("Tous"));
    }
    for (const o of r.options) {
      if (o.groupe !== groupe) {
        groupe = o.groupe;
        if (groupe) titreGroupe(groupe);
      }
      ligne(o);
    }
    if (!r.options.length) liste.append(el("li", { class: "liste-vide", role: "presentation" }, tr("Aucun résultat.")));
    compte.textContent = r.caches ? tr("{n} autres : tapez pour les trouver.", { n: r.caches }) : champ.value.trim() ? pluriel(r.trouves, N_("{n} résultat"), N_("{n} résultats")) : "";
    actif = champ.value.trim() ? (visibles.length ? 0 : -1) : visibles.findIndex((v) => v.o.valeur === valeur);
    marquer();
  };

  const placer = () => {
    if (feuille) return;
    const r = bouton.getBoundingClientRect();
    const largeur = Math.min(Math.max(r.width, 340), innerWidth - 16);
    const dessous = innerHeight - r.bottom - 12;
    const enBas = dessous >= 260 || dessous >= r.top - 12;
    const hauteur = Math.max(200, Math.min(420, enBas ? dessous : r.top - 12));
    Object.assign(boite.style, { width: `${largeur}px`, left: `${Math.max(8, Math.min(r.left, innerWidth - largeur - 8))}px`, maxHeight: `${hauteur}px`, top: enBas ? `${r.bottom + 4}px` : "", bottom: enBas ? "" : `${innerHeight - r.top + 4}px` });
  };

  function fermer(rendreFocus = true) {
    if (!fond.isConnected) return;
    fond.remove();
    document.removeEventListener("keydown", surEchap, true);
    removeEventListener("resize", placer);
    removeEventListener("hashchange", surAdresse);
    ouvert = null;
    bouton.setAttribute("aria-expanded", "false");
    if (rendreFocus && bouton.isConnected) bouton.focus({ preventScroll: true });
  }
  const surAdresse = () => fermer(false);

  champ.addEventListener("input", dessiner);
  // Sur le document et avant tout le monde : la fenêtre qui porte la liste ne doit pas se fermer avec elle, où que soit le curseur.
  const surEchap = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    fermer();
  };
  boite.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!visibles.length) return;
      actif = e.key === "ArrowDown" ? (actif + 1) % visibles.length : (actif <= 0 ? visibles.length : actif) - 1;
      marquer();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const v = visibles[actif];
      if (v) (fermer(), choisir(select, v.o.valeur));
    } else if (e.key === "Tab") fermer();
  });
  fond.addEventListener("mousedown", (e) => e.target === fond && (e.preventDefault(), fermer()));
  addEventListener("resize", placer);
  addEventListener("hashchange", surAdresse);
  document.addEventListener("keydown", surEchap, true);
  document.body.append(fond);
  bouton.setAttribute("aria-expanded", "true");
  ouvert = { select, fermer };
  dessiner();
  placer();
  // Au doigt, le clavier ne s'ouvre pas tout seul : il cacherait la moitié de la liste avant qu'on l'ait vue.
  if (matchMedia("(pointer: coarse)").matches) {
    champ.setAttribute("tabindex", "0");
    boite.setAttribute("tabindex", "-1");
    boite.focus({ preventScroll: true });
  } else champ.focus({ preventScroll: true });
}

const listesDans = (n) => (n.nodeType !== 1 ? [] : n.tagName === "SELECT" ? [n] : [...n.getElementsByTagName("select")]);

export function surveillerListes(racine = document.body) {
  const observateur = new MutationObserver((mutations) => {
    const aRevoir = new Set();
    for (const m of mutations) {
      const hote = m.target.nodeType === 1 ? m.target.closest("select") : null;
      if (hote) aRevoir.add(hote);
      for (const n of m.addedNodes || []) for (const s of listesDans(n)) aRevoir.add(s);
      for (const n of m.removedNodes || []) for (const s of listesDans(n)) if (!s.isConnected && decorees.has(s)) retirer(s);
    }
    for (const s of aRevoir) if (s.isConnected) rafraichir(s);
    if (ouvert && !ouvert.select.isConnected) ouvert.fermer(false);
  });
  observateur.observe(racine, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "aria-invalid"] });
  for (const s of listesDans(racine)) rafraichir(s);
  return observateur;
}
