// Comptabilité (03.12.2026) : un seul écran pour toutes les entreprises de l'organisation. « Devoir switcher entre ZTP et Secret pour avoir accès aux
// différentes fenêtres comme la banque et l'onglet fiduciaire » (Jérémy) : ici, le mois d'un coup d'œil, puis Banque, Fiduciaire, Relevés, À encaisser
// et Dû en onglets, avec un filtre d'entreprise qui ne touche pas à l'entreprise ouverte dans le menu.
// Adresses : #/comptabilite, #/comptabilite/2026-11, #/comptabilite/2026-11/banque?e=<entreprise>. Les anciennes (#/banque, #/fiduciaire,
// #/fiduciaire/releves, #/encaisser, #/du) ouvrent le même écran, sur leur onglet et sur l'entreprise active.
import { etat, naviguer } from "../etat.mjs";
import { h, puces, squelette, icone } from "../ui.mjs";
import { tr, N_, moisLong } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { moisVoisin } from "../releves-calc.mjs";
import { vide } from "./commun.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { ongletsReunis } from "../comptabilite-acces.mjs";
import { accesDeLaPersonne } from "../comptabilite-donnees.mjs";
import { lireAdresse, adresseCompta } from "../comptabilite-calc.mjs";

const NOMS = { banque: N_("Banque"), fiduciaire: N_("Fiduciaire"), releves: N_("Relevés"), encaisser: N_("À encaisser"), du: N_("Dû aux partenaires") };
export const nomMois = (mois) => `${moisLong(`${mois}-01`)} ${mois.slice(0, 4)}`;
// Un lien qui sort de l'écran vers une fiche : ouverte dans son entreprise, avec de quoi revenir ici (app.mjs lit « retour=compta »).
const lienSortant = (cx, adresse) => {
  const a = cx.lien(adresse);
  return `${a}${a.includes("?") ? "&" : "?"}retour=compta`;
};
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export async function vueComptabilite() {
  if (!document.querySelector('link[data-feuille="comptabilite"]')) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "comptabilite", href: new URL("css/comptabilite.css", document.baseURI).href }));
  const titre = tr("Comptabilité");
  const acces = accesDeLaPersonne();
  if (!acces.length) return h("div", { "data-titre": titre }, h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Accès réservé"), tr("Cet écran demande un droit comptable dans au moins une entreprise.")));
  const a = lireAdresse(location.hash);
  const ajd = jourLocal();
  const courant = ajd.slice(0, 7);
  // On clôture le mois d'avant : c'est lui qui s'ouvre.
  const mois = a.mois && a.mois <= courant ? a.mois : moisVoisin(courant, -1);
  const reunis = ongletsReunis(acces);
  const choisie = a.ancienne ? etat.entiteId : a.entite;
  const entite = acces.some((x) => x.id === choisie) ? choisie : null;
  const visibles = entite ? acces.filter((x) => x.id === entite) : acces;
  // Une seule chose à faire ici (préparer les factures, par exemple) : elle s'ouvre directement.
  const onglet = a.onglet && reunis.includes(a.onglet) ? a.onglet : null;
  const adresse = (x = {}) => adresseCompta({ mois, onglet, entite, ...x });

  const lien = (cle, libelle) => h("a", { href: adresse({ onglet: cle }), "aria-current": onglet === cle ? "page" : null }, libelle);
  const pas = (n, libelle) => {
    const m = moisVoisin(mois, n);
    return m > courant
      ? h("span", { class: "bouton-icone compta-pas inactif", "aria-hidden": "true" }, icone(n < 0 ? "chevron-gauche" : "chevron-droite", 20))
      : h("a", { class: "bouton-icone compta-pas", href: adresse({ mois: m, detail: null }), "aria-label": `${libelle}, ${nomMois(m)}`, title: majuscule(nomMois(m)) }, icone(n < 0 ? "chevron-gauche" : "chevron-droite", 20));
  };
  const corps = h("div", { class: "compta-corps" }, squelette(5));
  const racine = h(
    "div",
    { "data-titre": `${titre}, ${nomMois(mois)}`, "data-large": true, class: "comptabilite" },
    h(
      "div",
      { class: "compta-tete" },
      h("h1", null, titre),
      h("div", { class: "compta-mois", role: "group", "aria-label": tr("Mois") }, pas(-1, tr("Mois précédent")), h("strong", null, majuscule(nomMois(mois))), pas(1, tr("Mois suivant"))),
      acces.length > 1
        ? puces({ libelle: tr("Entreprise"), valeur: entite || "", options: [{ valeur: "", libelle: tr("Toutes") }, ...acces.map((x) => ({ valeur: x.id, libelle: contexteEntreprise(x.id).nom() }))], onchange: (v) => naviguer(adresse({ entite: v || null, detail: null })) }).noeud
        : null
    ),
    reunis.length ? h("nav", { class: "compta-onglets", "aria-label": titre }, lien(null, tr("Le mois")), reunis.map((o) => lien(o, tr(NOMS[o])))) : null,
    corps
  );
  const { vueMois } = await import("./comptabilite-mois.mjs");
  corps.replaceChildren(await vueMois({ acces: visibles, mois, ajd, adresse, sortie: lienSortant, onglets: { entite } }));
  return racine;
}
