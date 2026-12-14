// Tri par en-tête (07.12.2026) pour les écrans qui dessinent eux-mêmes leur tableau (groupes par partenaire, par genre, bandeaux) : mêmes classes et même
// logique que listeAdaptative (commun.mjs), pour qu'un en-tête triable se lise partout pareil. Le choix est gardé par `id` tant que l'outil reste ouvert.
//   triColonnes({ id, colonnes: [{ cle, titre, valeur(l) }], depart: { cle, decroissant } | null, surChangement() })
//     → { ordre(), actif(), trier(lignes), entete(cle, titre, classe), selecteur() }
// Sans clé choisie (« Ordre d'origine »), `trier` rend les lignes telles quelles : l'écran garde alors ses groupes.
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { trier } from "../mobile-calc.mjs";
import { etat } from "../etat.mjs";

// Les écrans à cartes (téléphone, paysage de téléphone, petite tablette) : la même condition que leurs tableaux.
export const TELEPHONE_MQ = "not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)";
// Le choix gardé est celui de la personne connectée : une autre personne, dans le même onglet, repart de zéro.
export const cleGardee = (id) => `${(etat.session && etat.session.id) || ""}|${id}`;

const gardes = new Map();
let compteur = 0;

export function triColonnes({ id, colonnes, depart = null, surChangement = () => {} }) {
  const cle = cleGardee(id);
  const garde = gardes.get(cle);
  let ordre = garde && colonnes.some((c) => c.cle === garde.cle) ? { ...garde } : depart ? { cle: depart.cle, decroissant: !!depart.decroissant } : { cle: null, decroissant: false };
  const choisir = (cle, decroissant) => {
    ordre = { cle, decroissant };
    gardes.set(cle, { ...ordre });
    surChangement();
  };
  const idSelecteur = `tri-${++compteur}`;
  return {
    ordre: () => ({ ...ordre }),
    // Poser un tri (vue choisie, réglage « Personnaliser ») : il remplace le choix gardé, sans redessiner.
    poser(t) {
      ordre = t && colonnes.some((c) => c.cle === t.cle) ? { cle: t.cle, decroissant: !!t.decroissant } : depart ? { cle: depart.cle, decroissant: !!depart.decroissant } : { cle: null, decroissant: false };
      gardes.delete(cle);
    },
    actif: () => !!ordre.cle,
    trier(lignes) {
      const c = colonnes.find((x) => x.cle === ordre.cle);
      return c ? trier(lignes, c.valeur, ordre.decroissant) : lignes.slice();
    },
    entete(cle, titre, classe = null) {
      const c = colonnes.find((x) => x.cle === cle);
      if (!c) return h("th", { scope: "col", class: classe }, titre);
      return h(
        "th",
        { scope: "col", class: classe, "aria-sort": ordre.cle === cle ? (ordre.decroissant ? "descending" : "ascending") : "none" },
        h("button", { type: "button", class: "tri-entete", onclick: () => choisir(cle, ordre.cle === cle && !ordre.decroissant) }, titre, h("span", { class: "tri-sens", "aria-hidden": "true" }, ordre.cle === cle ? (ordre.decroissant ? "↓" : "↑") : ""))
      );
    },
    // `partout` : le menu se montre aussi au bureau (une liste sans en-têtes de colonnes).
    selecteur({ partout = false } = {}) {
      return h(
        "div",
        { class: partout ? "tri-mobile" : "tri-mobile seulement-mobile" },
        h("label", { for: idSelecteur }, tr("Trier par")),
        h(
          "select",
          {
            id: idSelecteur,
            "data-natif": true,
            onchange: (e) => {
              const v = e.target.value;
              choisir(v ? v.split(":")[0] : null, v.endsWith(":desc"));
              document.getElementById(idSelecteur)?.focus();
            },
          },
          h("option", { value: "", selected: !ordre.cle }, tr("Ordre d'origine")),
          colonnes.flatMap((c) => [
            h("option", { value: `${c.cle}:asc`, selected: ordre.cle === c.cle && !ordre.decroissant }, tr("{colonne}, croissant", { colonne: c.titre })),
            h("option", { value: `${c.cle}:desc`, selected: ordre.cle === c.cle && ordre.decroissant }, tr("{colonne}, décroissant", { colonne: c.titre })),
          ])
        )
      );
    },
  };
}

// Une liste dont l'écran dessine lui-même les lignes : `rendre(visibles, tri)` rend le tableau et les cartes ; le menu « Trier par » du téléphone est posé ici.
export function listeRendue({ id, colonnes, depart = null, rendre, vide }) {
  const noeud = h("div", { class: "liste-rendue" });
  let lignes = [];
  const dessiner = () => {
    if (!lignes.length) return noeud.replaceChildren(vide);
    noeud.replaceChildren(tri.selecteur({ partout: matchMedia(TELEPHONE_MQ).matches }), rendre(lignes, tri));
  };
  const tri = triColonnes({ id, colonnes, depart, surChangement: dessiner });
  return {
    noeud,
    tri,
    mettre(nouvelles) {
      lignes = nouvelles;
      dessiner();
    },
  };
}
