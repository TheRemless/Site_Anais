// Les réglages de l'atelier appliqués au voucher et à la confirmation de réservation (atelier-calc.mjs) : lignes masquées, ordre, ajouts.
// Sans réglage, chaque fonction rend exactement ce qu'on lui donne, dans le même ordre : le voucher ne change pas.
import { h } from "../ui.mjs";
import { estMasque, ordonner, remplirAjout, texteAjout, libelleChoisi } from "../atelier-calc.mjs";

const enLignes = (t) => String(t).split("\n").flatMap((l, i) => (i ? [h("br"), l] : [l]));
const ajoutsDe = (d, section) => ((d && d.ajouts) || []).filter((a) => a.section === section);

// Un ajout prêt à imprimer : { libelle, valeur } (libellé et valeur déjà remplis), ou null quand il n'a rien à dire.
function lireAjout(a, vars, langue) {
  const libelle = remplirAjout(texteAjout(a.libelle, langue), vars) || "";
  const brut = texteAjout(a.texte, langue);
  const valeur = remplirAjout(brut, vars);
  if (valeur === null || (!libelle && !valeur)) return null;
  return { libelle, valeur };
}

// `paires` : [[id, nœud ou nœuds ou null]] dans l'ordre de départ. `ligne(libelle, valeur)` : la ligne « Libellé: valeur » du voucher ;
// `classe` : la classe des textes libres. Rend les nœuds à imprimer.
export function composerSection(disposition, section, paires, { vars = {}, langue = "en", ligne = null, classe = "v-ligne" } = {}) {
  const noeuds = new Map(paires.map(([id, n]) => [id, n]));
  for (const a of ajoutsDe(disposition, section)) {
    const x = lireAjout(a, vars, langue);
    let noeud = null;
    if (x && a.type === "ligne" && x.libelle && ligne) noeud = ligne(x.libelle, x.valeur);
    else if (x) noeud = h("p", { class: classe }, ...enLignes(x.valeur || x.libelle));
    noeuds.set(a.id, noeud);
  }
  const ordre = ordonner([...noeuds.keys()], ((disposition && disposition.ordre) || {})[section]);
  return ordre.filter((id) => !estMasque(disposition, id)).flatMap((id) => noeuds.get(id)).filter(Boolean);
}

// Les rubriques du cadre d'une confirmation de réservation ({ id, cle, valeur, date? }) : masquées, ordonnées, renommées, complétées.
export function composerRubriques(disposition, rubriques, { vars = {}, langue = "en", retour = false } = {}) {
  const parId = new Map();
  for (const c of rubriques) {
    // « Pickup and return » n'est pas « Pick up location » : un intitulé changé pour l'un ne s'applique pas à l'autre.
    const libre = retour && (c.id === "pickup" || c.id === "dropoff") ? "" : libelleChoisi(disposition, c.id, langue);
    parId.set(c.id, [...(parId.get(c.id) || []), libre ? { ...c, cle: libre } : c]);
  }
  for (const a of ajoutsDe(disposition, "reservation")) {
    const x = lireAjout(a, vars, langue);
    parId.set(a.id, x ? [{ id: a.id, cle: x.libelle.toUpperCase(), valeur: x.valeur }] : []);
  }
  const ordre = ordonner([...parId.keys()], ((disposition && disposition.ordre) || {}).reservation);
  return ordre.filter((id) => !estMasque(disposition, id)).flatMap((id) => parId.get(id));
}

// Le bas d'une confirmation de réservation : des paragraphes. `paires` comme pour une section.
export const composerPied = (disposition, paires, options) => composerSection(disposition, "pied", paires, { ...options, ligne: null, classe: null });
