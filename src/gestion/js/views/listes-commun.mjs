// Briques communes des listes et du répertoire, dessinées comme la maquette D (refonte fidèle, 07.12.2026) : en-tête de section (titre moyen,
// onglets sur la ligne du titre au bureau, sous le titre au téléphone), champ de recherche à loupe, sélecteur « Tous 43 », boutons de filtre
// avec leur compte, jauge d'état. Styles dans css/listes.css (chargerListesCss) : rien de ce fichier n'est dans le code du premier écran.
import { h, icone, saisie } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { chargerListesCss } from "./listes-css.mjs";

// La jauge de la maquette : cercle vide (rien reçu), moitié (payé en partie), plein (soldé), barré (annulé), point (sur place), pointillé (brouillon).
const NS = "http://www.w3.org/2000/svg";
export function jauge(code) {
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ class: "jauge", viewBox: "0 0 12 12", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(k, v);
  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
  };
  const cercle = { cx: "6", cy: "6", r: "4.75", fill: "none", stroke: "currentColor", "stroke-width": "1.5" };
  if (code === "brouillon") return el("circle", { ...cercle, "stroke-dasharray": "2.4 1.8" }), svg;
  el("circle", cercle);
  if (code === "solde") el("circle", { cx: "6", cy: "6", r: "4.75", fill: "currentColor" });
  else if (code === "partiel" || code === "acompte") el("path", { d: "M6 1.25a4.75 4.75 0 0 1 0 9.5Z", fill: "currentColor" });
  else if (code === "annule" || code === "sans_suite") el("path", { d: "M2.7 9.3 9.3 2.7", stroke: "currentColor", "stroke-width": "1.5" });
  else if (code === "sur_place") el("circle", { cx: "6", cy: "6", r: "1.8", fill: "currentColor" });
  return svg;
}

// Le statut d'un dossier en clair avec sa jauge (colonne « Statut » du tableau). `code` : le code de la jauge, `libelle` : le texte.
export const statutJauge = (code, libelle, ton = "") => h("span", { class: `lst-statut ${ton}` }, jauge(code), h("span", null, libelle));

// En-tête de section : titre, onglets (liens : l'adresse dit l'onglet, le retour arrière le retrouve), et à droite ce que l'écran y met.
// `onglets` : [{ libelle, href, actif, n }].
export function teteSection({ titre, onglets = [], droite = null, sous = null }) {
  chargerListesCss();
  return h(
    "div",
    { class: `lst-tete${onglets.length ? " avec-onglets" : ""}` },
    h("div", { class: "lst-titre" }, h("h1", null, titre), sous ? h("span", { class: "lst-sous" }, sous) : null),
    onglets.length
      ? h(
          "nav",
          { class: "lst-onglets", "aria-label": tr("Vues de {titre}", { titre }) },
          onglets.map((o) => h("a", { href: o.href, class: o.actif ? "actif" : null, "aria-current": o.actif ? "page" : null }, h("span", null, o.libelle), o.n ? h("span", { class: "n" }, String(o.n)) : null))
        )
      : null,
    droite ? h("div", { class: "lst-droite" }, droite) : null
  );
}

// Champ de recherche à loupe, avec sa croix d'effacement (44 px). `surSaisie(texte)` à chaque frappe.
export function champCherche({ id, valeur = "", placeholder, libelle, surSaisie }) {
  const entree = saisie(h("input", { id, type: "search", placeholder, value: valeur, autocomplete: "off", enterkeyhint: "search" }), "recherche");
  const croix = h("button", { type: "button", class: "lst-croix", "aria-label": tr("Effacer la recherche"), title: tr("Effacer la recherche"), hidden: !valeur }, icone("fermer", 16));
  const maj = () => (croix.hidden = !entree.value);
  entree.addEventListener("input", () => (maj(), surSaisie(entree.value)));
  croix.addEventListener("click", () => ((entree.value = ""), maj(), entree.focus(), surSaisie("")));
  return h("div", { class: "lst-ch" }, h("label", { for: id, class: "visuellement-cache" }, libelle), icone("recherche", 16), entree, croix);
}

// Sélecteur de la maquette au téléphone : on voit « Tous 43 ⌄ », le vrai <select> natif est posé dessus (le geste du système).
// `options` : [{ valeur, libelle, n, groupe }] ; les options d'un `groupe` vont dans un <optgroup>.
export function choixListe({ id, libelle, options, valeur, onchange, neutre = null }) {
  const courant = options.find((o) => o.valeur === valeur) || options[0];
  const opt = (o) => h("option", { value: o.valeur, selected: o.valeur === courant.valeur }, o.n != null ? `${o.libelle} (${o.n})` : o.libelle);
  const groupes = [...new Set(options.map((o) => o.groupe || ""))];
  const select = h(
    "select",
    { id, onchange: (e) => onchange(e.target.value) },
    groupes.map((g) => (g ? h("optgroup", { label: g }, options.filter((o) => o.groupe === g).map(opt)) : options.filter((o) => !o.groupe).map(opt)))
  );
  const actif = neutre !== null && courant.valeur !== neutre;
  return h(
    "label",
    { class: `lst-choix${actif ? " actif" : ""}` },
    h("span", { class: "lst-choix-vu", "aria-hidden": "true" }, h("span", { class: "lib" }, courant.libelle), courant.n != null ? h("span", { class: "n" }, String(courant.n)) : null, icone("chevron", 16)),
    h("span", { class: "visuellement-cache" }, libelle),
    select
  );
}

// Boutons de filtre du bureau (« Tous 43 », « À encaisser 18 »…) et, pour les filtres moins courants, un menu « Autres ».
// `principaux`, `autres` : [{ valeur, libelle, n }].
export function filtresBoutons({ libelle, principaux, autres = [], valeur, onchange }) {
  const dansAutres = autres.find((o) => o.valeur === valeur);
  return h(
    "div",
    { class: "lst-filtres", role: "group", "aria-label": libelle },
    principaux.map((o) => h("button", { type: "button", "aria-pressed": String(o.valeur === valeur), onclick: () => onchange(o.valeur) }, o.libelle, o.n != null ? h("span", { class: "n" }, String(o.n)) : null)),
    autres.length
      ? h(
          "label",
          { class: `lst-autres${dansAutres ? " actif" : ""}` },
          h("span", { class: "visuellement-cache" }, tr("Autres filtres")),
          h(
            "select",
            { onchange: (e) => e.target.value && onchange(e.target.value) },
            h("option", { value: "", selected: !dansAutres }, tr("Autres")),
            autres.map((o) => h("option", { value: o.valeur, selected: o.valeur === valeur }, o.n != null ? `${o.libelle} (${o.n})` : o.libelle))
          )
        )
      : null
  );
}

// En-tête de colonne qui trie (bureau) : un clic trie par cette colonne, un second inverse le sens.
export function thTri({ libelle, cle, tri, sens, onclick, classe = "" }) {
  const actif = tri === cle;
  return h(
    "th",
    { scope: "col", class: classe || null, "aria-sort": actif ? (sens > 0 ? "ascending" : "descending") : "none" },
    h("button", { type: "button", class: "lst-tri", onclick: () => onclick(cle) }, h("span", null, libelle), actif ? h("span", { class: "lst-sens", "aria-hidden": "true" }, sens > 0 ? "↑" : "↓") : null)
  );
}
