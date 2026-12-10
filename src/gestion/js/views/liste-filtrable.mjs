// Liste filtrable (07.12.2026) : recherche, puces avec compte, mois, filtres libres, tri sur chaque colonne, pied qui additionne la liste affichée.
// Un seul assemblage pour tous les écrans de fond (commissions, À encaisser, Dû aux partenaires, Relevés, Partenaires…), bâti sur les deux composants
// qui existent déjà : barreFiltres (recherche, puces, filtres, feuille « Filtrer » du téléphone) et listeAdaptative (tableau au bureau, cartes au
// téléphone, tri par en-tête ou menu « Trier par »). Le calcul vit dans liste-filtrable-calc.mjs.
//   listeFiltrable({
//     id,                                    // garde recherche, puce, mois et choix tant que l'outil reste ouvert (une liste par id)
//     lignes, texte(l),                      // toutes les lignes, sans filtre ; le texte où chercher
//     recherche: { placeholder, libelle },
//     puces: [{ valeur, libelle, test(l) }], // la première est « Toutes » (valeur "")
//     date(l), libelleMois,                  // active le filtre par mois (« Tous les mois » au départ) ; le libellé dit de quelle date il s'agit
//     extras: [{ cle, libelle, options: [{ valeur, libelle }], test(l, valeur) }],
//     colonnes, tri, actions, lien, pas,     // tels que pour listeAdaptative
//     puceDepart,                            // la puce choisie à la première ouverture (« Toutes » par défaut)
//     vide: [titre, texte],                  // quand il n'y a vraiment aucune ligne
//     pied(visibles) → [Node|texte, …],      // la somme de ce qui est affiché
//     avant: Node, apres(visibles),          // un bloc au-dessus de la liste (totaux par mois), redessiné par `apres` à chaque changement
//   })  →  { noeud, barre, liste, visibles() }
import { h } from "../ui.mjs";
import { tr, moisLong } from "../i18n.mjs";
import { barreFiltres, listeAdaptative } from "./commun.mjs";
import { filtrer, comptes, etatVide, filtresActifs, moisDesLignes } from "../liste-filtrable-calc.mjs";
import { listeRendue, cleGardee } from "./tri-colonnes.mjs";

const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const nomDuMois = (mois) => majuscule(`${moisLong(`${mois}-01`)} ${mois.slice(0, 4)}`);

// Une feuille de style propre à un écran, posée à la première visite (l'adresse reste écrite en toutes lettres : le build y met l'empreinte du contenu).
export function chargerFeuille(nom, adresse) {
  try {
    if (!document.querySelector(`link[data-feuille="${nom}"]`)) document.head.append(h("link", { rel: "stylesheet", "data-feuille": nom, href: new URL(adresse, document.baseURI).href }));
  } catch {
    // sans page réelle (essais en ligne de commande) : rien à charger
  }
}

// Les choix des listes ouvertes, gardés tant que l'outil reste ouvert (pas dans le navigateur : un filtre oublié ne cache jamais des lignes au prochain jour).
const gardes = new Map();
let compteur = 0;

export function listeFiltrable({ id, lignes, texte, recherche, puces = null, date = null, libelleMois = "", extras = [], colonnes, tri = null, actions = null, lien = null, pas = 100, puceDepart = "", vide, pied = null, avant = null, apres = null, rendre = null, tris = null, depart = null, surChangement = null }) {
  chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  const def = { texte, puces: puces ? puces.filter((p) => p.valeur) : null, date, extras };
  const mois = date ? moisDesLignes(lignes, date) : [];
  // Un choix gardé qui n'existe plus (autre mois, autre entreprise) revient au départ au lieu de vider la liste.
  // `depart` : des choix venus de l'adresse (#/tarifs?partenaire=…), qui l'emportent sur ceux gardés.
  const garde = gardes.get(cleGardee(id)) || { ...etatVide(def), puce: puceDepart };
  const etat = { ...etatVide(def), ...garde, ...(depart || {}), extras: { ...etatVide(def).extras, ...garde.extras, ...((depart || {}).extras || {}) } };
  if (etat.puce && !(def.puces || []).some((p) => p.valeur === etat.puce)) etat.puce = "";
  if (etat.mois && !mois.includes(etat.mois)) etat.mois = "";
  for (const x of extras) if (etat.extras[x.cle] && !x.options.some((o) => o.valeur === etat.extras[x.cle])) etat.extras[x.cle] = "";

  const videNoeud = h("div", { class: "vide" });
  // Deux façons de dessiner : listeAdaptative (tableau et cartes d'une seule description) ou `rendre(visibles, tri)` quand l'écran garde son propre dessin
  // (groupes, bandeaux) ; `tris` : [{ cle, titre, valeur(l) }] les colonnes triables de cet écran, `tri` le départ { cle, decroissant }.
  const liste = rendre ? listeRendue({ id, colonnes: tris || [], depart: tri, rendre, vide: videNoeud }) : listeAdaptative({ items: [], colonnes, tri, actions, lien, vide: videNoeud, pas });
  const etatTexte = h("p", { class: "liste-etat", "aria-live": "polite" });
  const piedNoeud = h("p", { class: "liste-pied", "aria-live": "polite", hidden: true });
  const filtresDef = [
    ...(date ? [{ cle: "mois", libelle: libelleMois || tr("Mois"), type: "select", neutre: "", valeur: etat.mois, options: [{ valeur: "", libelle: tr("Tous les mois") }, ...mois.map((m) => ({ valeur: m, libelle: nomDuMois(m) }))] }] : []),
    ...extras.map((x) => ({ cle: x.cle, libelle: x.libelle, type: "select", neutre: "", valeur: etat.extras[x.cle], options: [{ valeur: "", libelle: x.neutre || tr("Tous") }, ...x.options] })),
  ];
  let barre;
  let idPrefixe = "";
  let visibles = [];
  // Les comptes des puces et les choix d'un filtre suivent la recherche et les autres filtres (une puce annonce ce qu'elle montrerait). barreFiltres les
  // fixe à sa création : on les met à jour ici, sans toucher au composant (la feuille « Filtrer » du téléphone relit `filtresDef` à l'ouverture).
  const nombres = (parValeur) => {
    const boutons = [...barre.noeud.querySelectorAll(".puces .puce")];
    (puces || []).forEach((p, i) => {
      const n = parValeur[p.valeur];
      if (!boutons[i] || n === undefined) return;
      let pastille = boutons[i].querySelector(".puce-nombre");
      if (!pastille) boutons[i].append((pastille = h("span", { class: "puce-nombre" })));
      pastille.textContent = n;
    });
  };
  const options = (cle, nouvelles) => {
    const i = filtresDef.findIndex((f) => f.cle === cle);
    if (i < 0) return;
    filtresDef[i].options = nouvelles;
    const choix = barre.noeud.querySelector(`[id="${idPrefixe}filtre-b-${i}"]`);
    if (!choix) return;
    choix.replaceChildren(...nouvelles.map((o) => h("option", { value: o.valeur }, o.libelle)));
    choix.value = barre.valeurs()[cle] ?? "";
  };
  const effacer = () => barre.definir({ recherche: "", puces: "", mois: "", ...Object.fromEntries(extras.map((x) => [x.cle, ""])) });

  const dessiner = () => {
    visibles = filtrer(lignes, def, etat);
    gardes.set(cleGardee(id), { recherche: etat.recherche, puce: etat.puce, mois: etat.mois, extras: { ...etat.extras } });
    const c = comptes(lignes, def, etat, Object.fromEntries(extras.map((x) => [x.cle, x.options.map((o) => o.valeur).filter(Boolean)])));
    if (puces) nombres(c.puces);
    if (date) options("mois", [{ valeur: "", libelle: `${tr("Tous les mois")} (${c.mois[""]})` }, ...mois.map((m) => ({ valeur: m, libelle: `${nomDuMois(m)} (${c.mois[m]})` }))]);
    for (const x of extras) options(x.cle, [{ valeur: "", libelle: `${x.neutre || tr("Tous")} (${c.extras[x.cle][""]})` }, ...x.options.map((o) => ({ valeur: o.valeur, libelle: `${o.libelle} (${c.extras[x.cle][o.valeur]})` }))]);
    const actif = filtresActifs(etat);
    videNoeud.replaceChildren(
      ...(!lignes.length
        ? [h("h2", null, vide[0]), vide[1] ? h("p", null, vide[1]) : null]
        : [h("h2", null, tr("Aucun résultat avec ces filtres")), h("p", null, etat.recherche.trim() ? tr("Rien ne correspond à « {recherche} ».", { recherche: etat.recherche.trim() }) : tr("Essayez un autre choix ou « Toutes ».")), h("button", { type: "button", class: "secondaire", onclick: effacer }, tr("Effacer les filtres"))])
    );
    liste.mettre(visibles);
    etatTexte.replaceChildren(...(actif && lignes.length ? [tr("{n} sur {total}", { n: visibles.length, total: lignes.length }), " · ", h("button", { type: "button", class: "lien", onclick: effacer }, tr("Effacer les filtres"))] : []));
    // Le pied additionne ce qui est affiché, jamais un autre ensemble ; sans ligne, il disparaît.
    piedNoeud.hidden = !visibles.length || !pied;
    if (pied) piedNoeud.replaceChildren(...(visibles.length ? pied(visibles) : []).map((x) => (x instanceof Node ? x : h("span", null, x))));
    if (apres) apres(visibles, etat);
    if (surChangement) surChangement(etat, visibles);
  };

  barre = barreFiltres({
    recherche: recherche ? { placeholder: recherche.placeholder, libelle: recherche.libelle, valeur: etat.recherche } : null,
    puces: puces ? { libelle: tr("Filtrer"), valeur: etat.puce, options: puces.map((p) => ({ valeur: p.valeur, libelle: p.libelle, nombre: p.valeur ? lignes.filter(p.test).length : lignes.length })) } : null,
    filtres: filtresDef,
    onchange: (v) => {
      etat.recherche = v.recherche || "";
      etat.puce = v.puces || "";
      etat.mois = v.mois || "";
      for (const x of extras) etat.extras[x.cle] = v[x.cle] || "";
      dessiner();
    },
  });
  // barreFiltres pose des identifiants fixes (filtre-recherche, filtre-b-0) : avec deux listes sur la même page, un libellé viserait le champ de l'autre.
  // Chaque liste reçoit donc ses propres identifiants, libellés compris.
  const prefixe = `lf${++compteur}-`;
  for (const el of barre.noeud.querySelectorAll('[id^="filtre-"]')) {
    const ancien = el.id;
    el.id = prefixe + ancien;
    for (const l of barre.noeud.querySelectorAll(`label[for="${ancien}"]`)) l.setAttribute("for", el.id);
  }
  idPrefixe = prefixe;
  dessiner();
  const noeud = h("div", { class: "liste-filtrable", "data-liste": id }, barre.noeud, etatTexte, avant, liste.noeud, piedNoeud);
  return { noeud, barre, liste, visibles: () => visibles, mois: (m) => barre.definir({ mois: m }), etat: () => etat };
}
