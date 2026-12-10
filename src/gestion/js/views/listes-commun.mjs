// Briques communes des listes et du répertoire, dessinées comme la maquette D (refonte fidèle, 07.12.2026) : en-tête de section (titre moyen,
// onglets sur la ligne du titre au bureau, sous le titre au téléphone), champ de recherche à loupe, sélecteur « Tous 43 », boutons de filtre
// avec leur compte, jauge d'état. Styles dans css/listes.css (chargerListesCss) : rien de ce fichier n'est dans le code du premier écran.
import { h, icone, saisie } from "../ui.mjs";
import { tr, N_, localeActive } from "../i18n.mjs";
import { etat, peut, moduleActif } from "../etat.mjs";
import { agentActif } from "../agent-calc.mjs";
import { aujourdhui } from "../calc.mjs";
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
export function teteSection({ titre, onglets = [], droite = null, sous = null, aide = null }) {
  chargerListesCss();
  return h(
    "div",
    { class: `lst-tete${onglets.length ? " avec-onglets" : ""}` },
    h("div", { class: "lst-titre" }, h("h1", { title: aide }, titre), sous ? h("span", { class: "lst-sous" }, sous) : null),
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
export function thTri({ libelle, cle, tri, sens, onclick, classe = "", titre = null }) {
  const actif = tri === cle;
  return h(
    "th",
    { scope: "col", class: classe || null, "aria-sort": actif ? (sens > 0 ? "ascending" : "descending") : "none" },
    h("button", { type: "button", class: "lst-tri", title: titre, onclick: () => onclick(cle) }, h("span", null, libelle), actif ? h("span", { class: "lst-sens", "aria-hidden": "true" }, sens > 0 ? "↑" : "↓") : null)
  );
}

// Dates de la maquette : « Aujourd'hui », « Demain », sinon « mar. 8 déc. » (l'année si ce n'est pas celle d'aujourd'hui).
export const demainDe = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
export function jourRelatif(iso, ajd = aujourdhui()) {
  if (!iso) return tr("Date à fixer");
  if (iso === ajd) return tr("Aujourd'hui");
  if (iso === demainDe(ajd)) return tr("Demain");
  const options = { weekday: "short", day: "numeric", month: "short", timeZone: "UTC", ...(iso.slice(0, 4) !== ajd.slice(0, 4) ? { year: "numeric" } : {}) };
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeActive(), options);
}

// Les onglets de la section Partenaires (maquette D) : Liste, Tarifs, Trajets et Règles (module « trajets »), Temps de trajet (Assistant
// allumé, comme l'entrée du menu). Chaque onglet garde son adresse (#/tarifs, #/trajets…) : liens, favoris et palette ne changent pas.
export function ongletsPartenaires(actif) {
  const o = [["liste", N_("Liste"), "#/partenaires"], ["tarifs", N_("Tarifs"), "#/tarifs"]];
  if (moduleActif("trajets")) o.push(["trajets", N_("Trajets"), "#/trajets"], ["regles", N_("Règles"), "#/regles"]);
  if (agentActif(etat.db && etat.db.reglages) && peut("partenaires.lire") && peut("dossiers.ecrire")) o.push(["temps", N_("Temps de trajet"), "#/temps-trajets"]);
  return o.map(([cle, libelle, href]) => ({ libelle: tr(libelle), href, actif: cle === actif }));
}

// Un menu « … » : ancré sous son bouton à la souris, en feuille au doigt (même règle que les menus de l'Assistant). `entrees` : [[libellé, geste]].
export async function menuGestes(bouton, titre, entrees) {
  const m = await import("./agent-menu.mjs");
  let fermer = () => {};
  if (m.menuAncrePossible()) {
    fermer = m.menuAncre(bouton, tr("Plus d'actions : {libelle}", { libelle: titre }), h("div", null, entrees.map(([libelle, faire]) => h("button", { type: "button", onclick: () => (fermer(), faire()) }, libelle))));
    return;
  }
  const { modal } = await import("../ui.mjs");
  fermer = modal(tr("Plus d'actions : {libelle}", { libelle: titre }), h("div", { class: "modal-corps lst-menu" }, entrees.map(([libelle, faire]) => h("button", { class: "secondaire", type: "button", onclick: () => (fermer(), faire()) }, libelle))), { feuille: true, protege: false });
}
