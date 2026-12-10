// En-tête de section des écrans Argent et Pilotage (refonte fidèle à la maquette D, 07.12.2026) : un titre moyen et, sur la même ligne au bureau,
// les onglets de la section ; les plus rares passent dans « Plus ». Au téléphone, `selecteur` remplace les onglets par un choix d'écran à côté du
// titre (Argent), sinon les onglets passent sous le titre. Les deux dessins sont posés, la feuille montre l'un ou l'autre : rien ne dépend de la
// largeur au moment du rendu.
// `onglets` : [{ href, libelle, n, actif, rare }].
import { h, icone, modal } from "../ui.mjs";
import { tr, moisCourt, moisLong } from "../i18n.mjs";
import { naviguer } from "../etat.mjs";

// La feuille commune de ces écrans (posée une fois, comme css/banque.css) : ici css/comptabilite.css, qui porte l'en-tête.
export function chargerFeuillePilotage() {
  if (document.querySelector('link[data-feuille="comptabilite"]')) return;
  document.head.append(h("link", { rel: "stylesheet", "data-feuille": "comptabilite", href: new URL("css/comptabilite.css", document.baseURI || "http://localhost/gestion/").href }));
}

// Le menu « Plus » se referme quand on touche ailleurs ou qu'on choisit.
function menuPlus(rares, libelleActif) {
  const details = h("details", { class: `pil-plus${libelleActif ? " actif" : ""}` });
  const fermer = (e) => {
    // Écran quitté menu ouvert : l'écoute s'en va avec lui.
    if (!details.isConnected) return document.removeEventListener("click", fermer, true);
    if (!details.contains(e.target)) details.open = false;
  };
  details.addEventListener("toggle", () => (details.open ? document.addEventListener("click", fermer, true) : document.removeEventListener("click", fermer, true)));
  details.append(
    h("summary", { "aria-label": tr("Autres écrans") }, h("span", null, libelleActif || tr("Plus")), icone("chevron", 16)),
    h("div", { class: "pil-plus-menu", role: "list" }, rares.map((o) => h("a", { href: o.href, role: "listitem", "aria-current": o.actif ? "page" : null, onclick: () => (details.open = false) }, o.libelle)))
  );
  return details;
}

export function enteteSection({ titre, sous = null, onglets = [], droite = null, selecteur = false, libelleChoix = null }) {
  chargerFeuillePilotage();
  const principaux = onglets.filter((o) => !o.rare);
  const rares = onglets.filter((o) => o.rare);
  const actifRare = rares.find((o) => o.actif);
  const nav =
    onglets.length > 1
      ? h(
          "nav",
          { class: `pil-onglets${selecteur ? " avec-selecteur" : ""}`, "aria-label": titre },
          principaux.map((o) => h("a", { href: o.href, "aria-current": o.actif ? "page" : null }, o.libelle, o.n ? h("span", { class: "n" }, String(o.n)) : null)),
          rares.length ? menuPlus(rares, actifRare && actifRare.libelle) : null,
          // Téléphone : tous les onglets en ligne, le menu « Plus » n'y sert pas.
          rares.map((o) => h("a", { href: o.href, class: "pil-tel-seul", "aria-current": o.actif ? "page" : null }, o.libelle))
        )
      : null;
  const choix =
    selecteur && onglets.length > 1
      ? h(
          "label",
          { class: "pil-vues" },
          h("span", { class: "visuellement-cache" }, libelleChoix || tr("Écran")),
          h("select", { onchange: (e) => naviguer(e.target.value) }, onglets.map((o) => h("option", { value: o.href, selected: o.actif || null }, o.libelle)))
        )
      : null;
  return h(
    "div",
    { class: `pil-tete${choix ? " avec-choix" : ""}` },
    h("div", { class: "pil-titre" }, h("h1", null, titre), sous ? h("span", { class: "pil-sous" }, sous) : null),
    choix,
    nav,
    droite ? h("div", { class: "pil-droite" }, droite) : null
  );
}

const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// Le choix d'un mois et d'une année (08.12.2026, audit argent n° 14 : vingt-deux flèches pour revenir à janvier 2025). `mois` : celui montré
// (AAAA-MM), `max` : le dernier qu'on peut choisir, `aller(mois)` : ce qui suit le choix.
const PREMIERE_ANNEE = 2020;
export function choisirMois({ mois, max, aller }) {
  let annee = Number((mois || max).slice(0, 4));
  const titre = h("strong", { "aria-live": "polite" });
  const grille = h("div", { class: "pil-choix-grille" });
  const pas = (n, libelle) => h("button", { class: "pil-pas", type: "button", "aria-label": libelle, title: libelle, onclick: () => ((annee += n), dessiner()) }, icone(n < 0 ? "chevron-gauche" : "chevron-droite", 18));
  const avant = pas(-1, tr("Année précédente"));
  const apres = pas(1, tr("Année suivante"));
  const dessiner = () => {
    titre.textContent = String(annee);
    avant.disabled = annee <= PREMIERE_ANNEE;
    apres.disabled = annee >= Number(max.slice(0, 4));
    grille.replaceChildren(
      ...Array.from({ length: 12 }, (_, i) => {
        const m = `${annee}-${String(i + 1).padStart(2, "0")}`;
        return h("button", { type: "button", class: "pil-choix-mois", "data-mois": m, disabled: m > max, "aria-pressed": String(m === mois), "aria-label": `${moisLong(`${m}-01`)} ${annee}`, onclick: () => (fermer(), aller(m)) }, majuscule(moisCourt(`${m}-01`)));
      })
    );
  };
  dessiner();
  const fermer = modal(tr("Choisir le mois"), h("div", { class: "modal-corps pil-choix" }, h("div", { class: "pil-choix-annee" }, avant, titre, apres), grille), { feuille: true, protege: false });
  return fermer;
}

// La barre « ‹ Novembre 2026 › » : deux boutons bordés autour du mois. `vers(n)` : l'adresse du mois voisin, null quand on ne peut pas y aller.
// `choix` ({ mois, max, aller }) : toucher le nom du mois ouvre le choix d'un mois et d'une année.
export function barreMois({ libelle, vers, avant = tr("Mois précédent"), apres = tr("Mois suivant"), suite = null, choix = null }) {
  const pas = (n) => {
    const adresse = vers(n);
    const dessin = icone(n < 0 ? "chevron-gauche" : "chevron-droite", 18);
    return adresse ? h("a", { class: "pil-pas", href: adresse, "aria-label": n < 0 ? avant : apres, title: n < 0 ? avant : apres }, dessin) : h("span", { class: "pil-pas inactif", "aria-hidden": "true" }, dessin);
  };
  const nom = h("strong", { "aria-live": "polite" }, libelle);
  const centre = choix ? h("button", { type: "button", class: "pil-mois-nom", "aria-haspopup": "dialog", title: tr("Choisir le mois"), onclick: () => choisirMois(choix) }, nom, icone("chevron", 14)) : nom;
  return h("div", { class: "pil-mois-barre" }, h("div", { class: "pil-mois", role: "group", "aria-label": tr("Mois") }, pas(-1), centre, pas(1)), suite);
}
