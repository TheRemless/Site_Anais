// Comptabilité (03.12.2026) : un seul écran pour toutes les entreprises de l'organisation. « Devoir switcher entre ZTP et Secret pour avoir accès aux
// différentes fenêtres comme la banque et l'onglet fiduciaire » (Jérémy) : ici, le mois d'un coup d'œil, puis Banque, Fiduciaire, Relevés, À encaisser
// et Dû en onglets, avec un filtre d'entreprise qui ne touche pas à l'entreprise ouverte dans le menu.
// Adresses : #/comptabilite, #/comptabilite/2026-11, #/comptabilite/2026-11/banque?e=<entreprise>. Les anciennes (#/banque, #/fiduciaire,
// #/fiduciaire/releves, #/encaisser, #/du) ouvrent le même écran, sur leur onglet et sur l'entreprise active.
import { etat, naviguer } from "../etat.mjs";
import { CLE_ADRESSE_COMPTA } from "../retour-compta.mjs";
import { h, puces, icone } from "../ui.mjs";
import { tr, N_, moisLong } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { moisVoisin, peutVoirReleves } from "../releves-calc.mjs";
import { vide } from "./commun.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { ongletsReunis } from "../comptabilite-acces.mjs";
import { accesDeLaPersonne } from "../comptabilite-personne.mjs";
import { lireAdresse, adresseCompta, jusquA } from "../comptabilite-calc.mjs";

const NOMS = { banque: N_("Banque"), fiduciaire: N_("Fiduciaire"), releves: N_("Relevés"), encaisser: N_("À encaisser"), du: N_("Dû aux partenaires") };
const SANS = {
  banque: N_("{entreprise} n'a pas de banque dans l'outil."),
  fiduciaire: N_("{entreprise} n'émet pas de factures pour la fiduciaire."),
  releves: N_("{entreprise} n'a pas de relevés par partenaire."),
  encaisser: N_("{entreprise} n'a rien à encaisser ici."),
  du: N_("{entreprise} ne paie pas de partenaires."),
};
// Les onglets qu'on lit jusqu'à la fin du mois à clôturer, ou en entier.
const AVEC_PERIODE = ["fiduciaire", "encaisser", "du"];
export const nomMois = (mois) => `${moisLong(`${mois}-01`)} ${mois.slice(0, 4)}`;
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// Un lien qui sort de l'écran vers une fiche : ouverte dans son entreprise, avec de quoi revenir ici (app.mjs lit « retour=compta »).
const lienSortant = (cx, adresse) => {
  const a = cx.lien(adresse);
  return `${a}${a.includes("?") ? "&" : "?"}retour=compta`;
};

let visee = null;

export async function vueComptabilite() {
  if (!document.querySelector('link[data-feuille="comptabilite"]')) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "comptabilite", href: new URL("css/comptabilite.css", document.baseURI).href }));
  const titre = tr("Comptabilité");
  const acces = accesDeLaPersonne();
  const a = lireAdresse(location.hash);
  // Fiduciaire éteinte dans l'entreprise active, rouverte depuis les Réglages pour l'allumer ou revoir les factures émises : l'écran seul, comme avant.
  if (a.ancienne && ["fiduciaire", "releves"].includes(a.onglet) && !acces.some((x) => x.id === etat.entiteId && x.onglets.includes(a.onglet))) {
    const cx = contexteEntreprise();
    if (a.onglet === "fiduciaire" && cx.moduleActif("fiduciaire") && cx.peut("fiduciaire.gerer")) return (await import("./fiduciaire.mjs")).vueFiduciaire();
    if (a.onglet === "releves" && peutVoirReleves(cx.peut, { voitTout: cx.voitTout(), reglages: cx.reglages() })) return (await import("./releves.mjs")).vueReleves(a.mois, a.detail);
  }
  if (!acces.length) return h("div", { "data-titre": titre }, h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Accès réservé"), tr("Cet écran demande un droit comptable dans au moins une entreprise.")));
  const ajd = jourLocal();
  const courant = ajd.slice(0, 7);
  // On clôture le mois d'avant : c'est lui qui s'ouvre.
  const mois = a.mois && a.mois <= courant ? a.mois : moisVoisin(courant, -1);
  const choisie = a.ancienne ? (acces.some((x) => x.id === etat.entiteId && x.onglets.includes(a.onglet)) ? etat.entiteId : null) : a.entite;
  const entite = acces.some((x) => x.id === choisie) ? choisie : null;
  const visibles = entite ? acces.filter((x) => x.id === entite) : acces;
  const reunis = ongletsReunis(acces);
  // Une personne qui n'a qu'un onglet (préparer les factures, par exemple) arrive dessus, sans passer par le mois.
  const seulOnglet = acces.length === 1 && reunis.length === 1 && acces[0].onglets.length === 1 ? reunis[0] : null;
  const onglet = a.onglet && reunis.includes(a.onglet) ? a.onglet : seulOnglet;
  // Une ancienne adresse montre tout, comme l'écran d'avant ; un clic sur un chiffre du mois montre ce qui compte jusqu'à sa fin.
  const tout = a.ancienne || a.params.get("tout") === "1";
  // Changer de mois ou d'entreprise garde « Tous les mois » ; changer d'onglet revient au mois à clôturer.
  const adresse = (x = {}) => adresseCompta({ mois, onglet, entite, ...x, extra: { ...(tout && AVEC_PERIODE.includes(onglet) && !("onglet" in x) ? { tout: 1 } : {}), ...x.extra } });
  garderAdresse(adresse({ detail: a.detail, extra: Object.fromEntries([...a.params].filter(([k]) => k !== "e" && k !== "vers")) }));

  const lien = (cle, libelle) => h("a", { href: adresse({ onglet: cle }), "aria-current": onglet === cle ? "page" : null }, libelle);
  const pas = (n, libelle) => {
    const m = moisVoisin(mois, n);
    const dessin = icone(n < 0 ? "chevron-gauche" : "chevron-droite", 20);
    return m > courant ? h("span", { class: "compta-pas inactif", "aria-hidden": "true" }, dessin) : h("a", { class: "compta-pas", href: adresse({ mois: m }), "aria-label": `${libelle}, ${nomMois(m)}`, title: majuscule(nomMois(m)) }, dessin);
  };
  const corps = h("div", { class: "compta-corps" });
  const racine = h(
    "div",
    { "data-titre": `${onglet ? tr(NOMS[onglet]) : titre}, ${nomMois(mois)}`, "data-large": true, class: "comptabilite" },
    h(
      "div",
      { class: "compta-tete" },
      h("h1", null, titre),
      h("div", { class: "compta-mois", role: "group", "aria-label": tr("Mois") }, pas(-1, tr("Mois précédent")), h("strong", null, majuscule(nomMois(mois))), pas(1, tr("Mois suivant"))),
      acces.length > 1
        ? puces({ libelle: tr("Entreprise"), valeur: entite || "", options: [{ valeur: "", libelle: tr("Toutes") }, ...acces.map((x) => ({ valeur: x.id, libelle: contexteEntreprise(x.id).nom() }))], onchange: (v) => naviguer(adresse({ entite: v || null })) }).noeud
        : null
    ),
    seulOnglet ? null : h("nav", { class: "compta-onglets", "aria-label": titre }, lien(null, tr("Le mois")), reunis.map((o) => lien(o, tr(NOMS[o])))),
    corps
  );
  const recommencer = (err) => corps.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Lecture impossible")), h("p", null, err.message), h("button", { class: "secondaire", type: "button", onclick: () => naviguer(location.hash) }, tr("Réessayer"))));
  try {
    if (!onglet) {
      const { vueMois } = await import("./comptabilite-mois.mjs");
      corps.replaceChildren(await vueMois({ acces: visibles, mois, ajd, adresse, sortie: lienSortant, entite, banque: acces.some((x) => x.onglets.includes("banque")) }));
    } else corps.replaceChildren(...(await vueOnglet({ onglet, visibles, acces, mois, entite, tout, adresse, a })));
  } catch (err) {
    console.error(err);
    recommencer(err);
  }
  // Un chiffre du mois mène à son bloc, pas en haut de l'onglet.
  racine.apresInsertion = () => {
    // Téléphone : l'onglet ouvert et l'entreprise choisie se voient dans leur rangée, même les derniers.
    for (const choisi of racine.querySelectorAll('.compta-onglets [aria-current], .compta-tete .puce[aria-pressed="true"]')) choisi.parentElement.scrollLeft = choisi.offsetLeft - choisi.parentElement.offsetLeft - 32;
    const cible = racine.querySelector('[data-vise="1"]');
    if (cible && visee !== location.hash) cible.scrollIntoView({ block: "start" });
    // Une seule fois par clic : un encaissement redessine l'écran, la hauteur de lecture reste.
    visee = cible ? location.hash : null;
  };
  return racine;
}

// L'adresse où revenir depuis une fiche, gardée pour cette session.
const garderAdresse = (hash) => {
  try {
    sessionStorage.setItem(CLE_ADRESSE_COMPTA, hash);
  } catch {
    // sans stockage : le retour mène au mois à clôturer
  }
};

async function vueOnglet({ onglet, visibles, acces, mois, entite, tout, adresse, a }) {
  if (onglet === "banque") {
    const { vueBanque } = await import("./banque.mjs");
    return [await vueBanque({ integre: { entite, entites: acces.filter((x) => x.onglets.includes("banque")).map((x) => x.id), mois, adresse: (x) => adresse({ mois: x.mois, extra: { compte: x.compte, vue: x.vue } }), lien: lienSortant } })];
  }
  let concernes = visibles.filter((x) => x.onglets.includes(onglet));
  if (!concernes.length) return [vide(tr(SANS[onglet], { entreprise: contexteEntreprise(entite).nom() }), "", h("a", { class: "bouton secondaire", href: adresse({ entite: null }) }, tr("Voir toutes les entreprises")))];
  // Le relevé d'un partenaire : la fiche de son entreprise seule (r), sans toucher au filtre.
  const detail = onglet === "releves" ? a.detail : null;
  const proprietaire = a.params.get("r") || entite || (concernes.length === 1 ? concernes[0].id : null);
  if (detail && proprietaire) concernes = concernes.filter((x) => x.id === proprietaire);
  const blocs = [];
  // Une seule sélection à la fois : la barre d'action du bas est commune.
  const seul = (noeud) => blocs.forEach((b) => b.vue !== noeud && !b.vue.contains(noeud) && b.vue.decocher && b.vue.decocher());
  const commun = (cx) => ({ seul, lien: (adr) => lienSortant(cx, adr) });
  const fabriquer = {
    fiduciaire: async (cx) => (await import("./fiduciaire.mjs")).vueFiduciaire({ cx, integre: { ...commun(cx), mois: tout ? null : mois, voir: a.params.get("voir") } }),
    releves: async (cx) => (await import("./releves.mjs")).vueReleves(mois, detail ? encodeURIComponent(detail) : null, { cx, integre: { ...commun(cx), sortie: (adr) => lienSortant(cx, adr), lien: (m, cle) => adresse({ mois: m, detail: cle || null, extra: cle && !entite ? { r: cx.id } : {} }) } }),
    encaisser: async (cx) => (await import("./encaisser.mjs")).vueEncaisser({ cx, integre: { ...commun(cx), compte: tout ? null : jusquA(mois) } }),
    du: async (cx) => (await import("./du.mjs")).vueDu({ cx, integre: { ...commun(cx), mois: tout ? null : mois } }),
  }[onglet];
  blocs.push(...(await Promise.all(concernes.map(async (x) => ({ id: x.id, vue: await fabriquer(contexteEntreprise(x.id)) })))));
  const periode = AVEC_PERIODE.includes(onglet)
    ? puces({ libelle: tr("Période"), valeur: tout ? "tout" : "", options: [{ valeur: "", libelle: tr("Jusqu'à fin {mois}", { mois: moisLong(`${mois}-01`) }) }, { valeur: "tout", libelle: tr("Tous les mois") }], onchange: (v) => naviguer(adresse({ onglet, extra: { tout: v ? 1 : "" } })) }).noeud
    : null;
  if (periode) periode.classList.add("compta-periode");
  // Le nom de l'entreprise au-dessus de son bloc, dès que l'écran pourrait en montrer une autre.
  const nommer = acces.length > 1 && !entite;
  return [periode, ...blocs.map((b) => (nommer ? h("section", { class: "compta-bloc-entreprise", "data-vise": a.params.get("vers") === b.id ? "1" : null, "aria-label": contexteEntreprise(b.id).nom() }, h("h2", { class: "compta-nom" }, contexteEntreprise(b.id).nom()), b.vue) : b.vue))].filter(Boolean);
}
