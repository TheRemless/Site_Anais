// Feuille « Plus » du téléphone (refonte fidèle à la maquette D, 07.12.2026), chargée au toucher : la coque (app.mjs) lui passe ses écrans et ses
// briques (liens par section, compte, langue, outils), pour que le menu reste le même partout.
import { etat, entitesAccessibles, changerEntite, moduleActif, modeExcursions, modeTaxi } from "./etat.mjs";
import { h, modal, icone } from "./ui.mjs";
import { tr } from "./i18n.mjs";
import { adresseApresEntreprise } from "./coque-calc.mjs";

// Feuille « Plus » du téléphone, fidèle à la maquette D (07.12.2026) : Clients, Partenaires, Conversations, Ce que l'Assistant a fait, Réglages,
// Feuille du jour, Mon compte ; puis Mes retours et Ce que l'outil note ; puis les autres écrans ouverts à la personne (aucune entrée ne se perd) ;
// enfin l'entreprise et la langue. Ce qui est déjà dans la barre du bas n'y revient pas.
const EN_TETE_PLUS = ["clients", "catalogue", "partenaires", "agent", "agent-historique", "reglages"];
// `menu` : le menu déjà disposé (ecrans-calc.mjs), sans les écrans masqués.
export function ouvrirPlusFeuille({ onglets, menu, sections, ouvrirMonCompte, selecteurLangue, outilsCompte, peutQuitter }) {
  const tous = [{ titre: "", items: menu.principales }, ...(menu.reglages ? [{ titre: "", items: [menu.reglages] }] : []), ...menu.autres];
  const items = tous.flatMap((g) => g.items).filter((e) => !onglets.includes(e.cle));
  const a = (cle) => items.find((e) => e.cle === cle);
  let fermer;
  const apres = () => fermer();
  const ligne = (contenu) => h("li", null, contenu);
  const chevron = () => icone("chevron-droite", 18);
  const lien = (e, libelle = e.libelle) => h("a", { href: e.href, "data-cle": e.cle, class: "lien-ecran", onclick: apres }, icone(e.icone, 20), h("span", null, libelle), e.badge ? h("span", { class: "badge", "aria-label": e.badgeLibelle || null }, e.badge) : null, chevron());
  const geste = (ic, libelle, onclick) => h("button", { type: "button", class: "lien-ecran", onclick }, icone(ic, 20), h("span", null, libelle), chevron());
  const feuilleDuJour = moduleActif("reservations") && (modeExcursions() || modeTaxi());
  // Menu rangé par l'agence (« Personnaliser ») : la feuille suit son ordre, ce qui est « en haut » en tête.
  const enTete = menu.regle ? [...menu.principales.map((e) => e.cle), "reglages"] : EN_TETE_PLUS;
  const tete = [
    ...enTete.map(a).filter(Boolean).map((e) => lien(e, e.cle === "agent" ? tr("Conversations") : e.libelle)),
    feuilleDuJour ? h("a", { href: "#/feuille", class: "lien-ecran", onclick: apres }, icone("doc", 20), h("span", null, tr("Feuille du jour")), chevron()) : null,
    geste("personne", tr("Mon compte"), () => ouvrirMonCompte(apres)),
  ].filter(Boolean);
  const retours = ["retours", "retours-notes"].filter((c) => !enTete.includes(c)).map(a).filter(Boolean).map((e) => lien(e));
  const pris = new Set([...enTete, "retours", "retours-notes"]);
  const autres = tous.map((g) => ({ ...g, items: g.items.filter((e) => !onglets.includes(e.cle) && !pris.has(e.cle)) })).filter((g) => g.items.length);
  fermer = modal(
    tr("Plus"),
    h(
      "div",
      { class: "feuille-menu plus-fidele" },
      h("ul", { class: "plus-nav" }, tete.map(ligne)),
      retours.length ? h("ul", { class: "plus-nav" }, retours.map(ligne)) : null,
      autres.length ? h("details", { class: "plus-autres" }, h("summary", { class: "lien-ecran" }, icone("menu", 20), h("span", null, tr("Autres écrans")), icone("chevron", 18)), sections(autres, apres)) : null,
      choixEntreprise(apres, peutQuitter),
      h("fieldset", { class: "plus-choix" }, h("legend", null, tr("Langue")), selecteurLangue(apres)),
      h("div", { class: "menu-outils" }, outilsCompte(apres))
    ),
    { feuille: true }
  );
}
// L'entreprise en cases à cocher, comme la maquette (le sélecteur de la barre du haut reste) : même garde que lui (réglages pas enregistrés).
function choixEntreprise(apres, peutQuitter) {
  const liste = entitesAccessibles();
  if (liste.length < 2) return null;
  return h(
    "fieldset",
    { class: "plus-choix" },
    h("legend", null, tr("Entreprise")),
    h("div", { class: "plus-cases" }, liste.map((e) => h("label", { class: "plus-case" }, h("input", { type: "radio", name: "plus-entreprise", value: e.id, checked: e.id === etat.entiteId || null, onchange: async (ev) => {
      if (!(await peutQuitter())) return void (ev.target.checked = false);
      apres();
      changerEntite(e.id, { vers: adresseApresEntreprise(location.hash) });
    } }), h("span", null, e.nom))))
  );
}
