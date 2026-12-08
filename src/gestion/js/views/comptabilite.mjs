// Argent (Comptabilité du 03.12.2026, redessinée comme la maquette D le 07.12.2026) : le mois à boucler, puis À encaisser, Dû aux partenaires, Banque,
// Relevés et Fiduciaire, avec Statistiques et Toutes les entreprises dans le même choix d'écran. Argent suit l'entreprise du menu (barre latérale au
// bureau, barre du haut au téléphone) ; « Le mois » rappelle en bas ce qui reste dans les autres entreprises de la personne.
// Adresses : #/comptabilite, #/comptabilite/2026-11, #/comptabilite/2026-11/banque. Les anciennes (#/banque, #/fiduciaire, #/fiduciaire/releves,
// #/encaisser, #/du) ouvrent le même écran sur leur onglet ; « e=<entreprise> » d'avant change l'entreprise du menu.
import { etat, naviguer } from "../etat.mjs";
import { CLE_ADRESSE_COMPTA } from "../retour-compta.mjs";
import { h, puces } from "../ui.mjs";
import { tr, N_, moisLong } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { moisVoisin, peutVoirReleves } from "../releves-calc.mjs";
import { vide } from "./commun.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { accesDeLaPersonne } from "../comptabilite-personne.mjs";
import { lireAdresse, adresseCompta, jusquA } from "../comptabilite-calc.mjs";
import { enteteSection, barreMois, chargerFeuillePilotage } from "./pilotage-tete.mjs";
import { enteteArgent, nomOnglet, remplacer } from "./comptabilite-vues.mjs";

export const NOMS = { banque: N_("Banque"), fiduciaire: N_("Fiduciaire"), releves: N_("Relevés"), encaisser: N_("À encaisser"), commissions: N_("Commissions"), du: N_("Dû aux partenaires") };
const SANS = {
  banque: N_("{entreprise} n'a pas de banque dans l'outil."),
  fiduciaire: N_("{entreprise} n'émet pas de factures pour la fiduciaire."),
  releves: N_("{entreprise} n'a pas de relevés par partenaire."),
  encaisser: N_("{entreprise} n'a rien à encaisser ici."),
  commissions: N_("{entreprise} n'a pas de commissions de courses."),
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

// Retour d'une fiche par son lien « ‹ Argent » (une navigation neuve, que la coque remet en haut) : la page reprend où on l'avait laissée.
// La position se note quand on part vers la fiche, et se rend quand on en revient sur la même adresse.
let dernierY = 0;
let sortie = null;
let aRestaurer = null;
const estCompta = (hash) => /^#\/(comptabilite|banque|encaisser|du|fiduciaire)\b/.test(hash || "");
const hashDe = (url) => (String(url || "").match(/#.*$/) || [""])[0];
addEventListener("scroll", () => estCompta(location.hash) && (dernierY = scrollY), { passive: true });
addEventListener("hashchange", (e) => {
  // Un redessin demandé par l'outil (évènement sans adresses) ne compte pas.
  if (!e.oldURL || !e.newURL) return;
  const avant = hashDe(e.oldURL);
  const apres = hashDe(e.newURL);
  if (estCompta(avant) && /[?&]retour=compta/.test(apres)) sortie = { hash: avant, y: dernierY };
  else if (estCompta(apres) && /[?&]retour=compta/.test(avant) && sortie && sortie.hash === apres) aRestaurer = sortie.y;
  else if (!/[?&]retour=compta/.test(apres)) sortie = null;
});

export async function vueComptabilite() {
  chargerFeuillePilotage();
  const titre = tr("Argent");
  const acces = accesDeLaPersonne();
  const a = lireAdresse(location.hash);
  // Argent suit l'entreprise du menu (maquette D) : la seule lecture du menu de l'écran, les vues reçoivent ensuite leur entreprise.
  const menu = etat.entiteId;
  const cxMenu = contexteEntreprise(menu);
  // Fiduciaire éteinte dans l'entreprise active, rouverte depuis les Réglages pour l'allumer ou revoir les factures émises : l'écran seul, comme avant.
  if (a.ancienne && ["fiduciaire", "releves"].includes(a.onglet) && !acces.some((x) => x.id === menu && x.onglets.includes(a.onglet))) {
    const cx = cxMenu;
    if (a.onglet === "fiduciaire" && cx.moduleActif("fiduciaire") && cx.peut("fiduciaire.gerer")) return (await import("./fiduciaire.mjs")).vueFiduciaire();
    if (a.onglet === "releves" && peutVoirReleves(cx.peut, { voitTout: cx.voitTout(), reglages: cx.reglages() })) return (await import("./releves.mjs")).vueReleves(a.mois, a.detail);
  }
  if (!acces.length) return h("div", { "data-titre": titre, class: "comptabilite" }, enteteSection({ titre }), vide(tr("Accès réservé"), tr("Cet écran demande un droit comptable dans au moins une entreprise.")));
  // Argent suit l'entreprise du menu (maquette D). Une adresse d'avant qui en nomme une autre (« e= ») passe par le changement d'entreprise commun
  // (« entite= », app.mjs), puis revient ici.
  if (a.entite && a.entite !== menu && acces.some((x) => x.id === a.entite)) {
    const p = new URLSearchParams(a.params);
    p.delete("e");
    p.set("entite", a.entite);
    setTimeout(() => location.replace(`${location.hash.split("?")[0]}?${p}`));
    return h("div", { "data-titre": titre, class: "comptabilite" });
  }
  // L'entreprise demandée par l'adresse est appliquée (app.mjs) : l'adresse la perd, elle ne la redemandera pas au retour arrière.
  if (a.params.has("entite")) {
    const p = new URLSearchParams(a.params);
    p.delete("entite");
    history.replaceState(history.state, "", `${location.hash.split("?")[0]}${p.toString() ? `?${p}` : ""}`);
  }
  const ici = acces.find((x) => x.id === menu);
  // L'entreprise du menu n'a rien d'argent pour cette personne : on lui dit où elle en a.
  if (!ici) {
    const ailleurs = acces.map((x) => h("li", null, h("a", { class: "bouton secondaire", href: `${adresseCompta({ mois: moisVoisin(jourLocal().slice(0, 7), -1) })}?entite=${x.id}`, onclick: remplacer }, contexteEntreprise(x.id).nom())));
    return h("div", { "data-titre": titre, class: "comptabilite" }, enteteSection({ titre }), vide(tr("Rien à montrer dans {entreprise}", { entreprise: cxMenu.nom() }), tr("Vos droits ouvrent Argent dans une autre entreprise :")), h("ul", { class: "compta-ailleurs" }, ailleurs));
  }
  const ajd = jourLocal();
  const courant = ajd.slice(0, 7);
  // On clôture le mois d'avant : c'est lui qui s'ouvre.
  const mois = a.mois && a.mois <= courant ? a.mois : moisVoisin(courant, -1);
  const entite = ici.id;
  const visibles = [ici];
  const siens = ici.onglets.filter((o) => o !== "salaires");
  // Une personne qui n'a qu'un onglet ici (préparer les factures, par exemple) arrive dessus, sans passer par le mois.
  const seulOnglet = siens.length === 1 ? siens[0] : null;
  const onglet = a.onglet && siens.includes(a.onglet) ? a.onglet : seulOnglet;
  // Une ancienne adresse montre tout, comme l'écran d'avant ; un clic sur un chiffre du mois montre ce qui compte jusqu'à sa fin.
  const tout = a.ancienne || a.params.get("tout") === "1";
  // Changer de mois garde « Tous les mois » ; changer d'onglet revient au mois à clôturer.
  const adresse = (x = {}) => adresseCompta({ mois, onglet, ...x, entite: null, extra: { ...(tout && AVEC_PERIODE.includes(onglet) && !("onglet" in x) ? { tout: 1 } : {}), ...x.extra } });
  garderAdresse(adresse({ detail: a.detail, extra: Object.fromEntries([...a.params].filter(([k]) => !["e", "vers", "entite"].includes(k))) }));

  const corps = h("div", { class: "compta-corps" });
  // La barre du mois sur le mois, la Banque et les Relevés ; À encaisser, Dû et Fiduciaire n'ont que la période (maquette D).
  // Sans « Le mois » (une seule vue ouverte), la barre reste sur sa vue : c'est le seul moyen de changer de mois.
  const avecMois = ([null, "banque", "releves"].includes(onglet) || (seulOnglet && AVEC_PERIODE.includes(onglet))) && !(onglet === "releves" && a.detail);
  const racine = h(
    "div",
    { "data-titre": `${onglet ? nomOnglet(onglet) : titre}, ${nomMois(mois)}`, "data-large": true, class: `comptabilite compta-${onglet || "mois"}` },
    enteteArgent(onglet || (seulOnglet ? seulOnglet : "mois"), { mois }),
    avecMois ? barreMois({ libelle: majuscule(nomMois(mois)), vers: (n) => (moisVoisin(mois, n) > courant ? null : adresse({ mois: moisVoisin(mois, n) })), avant: tr("Mois précédent, {mois}", { mois: nomMois(moisVoisin(mois, -1)) }), apres: tr("Mois suivant, {mois}", { mois: nomMois(moisVoisin(mois, 1)) }), choix: { mois, max: courant, aller: (m) => naviguer(adresse({ mois: m })) } }) : null,
    corps
  );
  const recommencer = (err) => corps.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Lecture impossible")), h("p", null, err.message), h("button", { class: "secondaire", type: "button", onclick: () => naviguer(location.hash) }, tr("Réessayer"))));
  try {
    if (!onglet) {
      const { vueMois } = await import("./comptabilite-mois.mjs");
      // Toutes les entreprises de la personne sont lues (les questions et la pastille du menu les comptent toutes) ; seule celle du menu est détaillée.
      corps.replaceChildren(await vueMois({ acces, mois, ajd, adresse, sortie: lienSortant, entite, tous: acces }));
    } else corps.replaceChildren(...(await vueOnglet({ onglet, visibles, acces, mois, entite, tout, adresse, a })));
  } catch (err) {
    console.error(err);
    recommencer(err);
  }
  // Un chiffre du mois mène à son bloc, pas en haut de l'onglet.
  racine.apresInsertion = () => {
    // Téléphone : l'onglet ouvert se voit dans sa rangée, même le dernier.
    for (const choisi of racine.querySelectorAll(".pil-onglets > [aria-current]")) choisi.parentElement.scrollLeft = choisi.offsetLeft - choisi.parentElement.offsetLeft - 32;
    if (aRestaurer !== null) {
      const y = aRestaurer;
      aRestaurer = null;
      requestAnimationFrame(() => (scrollTo(0, y), requestAnimationFrame(() => scrollTo(0, y))));
      return;
    }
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
  // Argent suit l'entreprise du menu : plus de vue « toutes les entreprises » vers laquelle renvoyer (relecture du 07.12.2026).
  if (!concernes.length) return [vide(tr(SANS[onglet], { entreprise: contexteEntreprise(entite).nom() }))];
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
    encaisser: async (cx) => (await import("./encaisser.mjs")).vueEncaisser({ cx, integre: { ...commun(cx), compte: tout ? null : jusquA(mois), vue: a.params.get("vue"), duMenu: cx.id === entite } }),
    commissions: async (cx) => (await import("./commissions.mjs")).vueCommissions({ cx, integre: commun(cx) }),
    du: async (cx) => (await import("./du.mjs")).vueDu({ cx, integre: { ...commun(cx), mois: tout ? null : mois } }),
  }[onglet];
  blocs.push(...(await Promise.all(concernes.map(async (x) => ({ id: x.id, vue: await fabriquer(contexteEntreprise(x.id)) })))));
  const periode = AVEC_PERIODE.includes(onglet)
    ? puces({ libelle: tr("Période"), valeur: tout ? "tout" : "", options: [{ valeur: "", libelle: tr("Jusqu'à fin {mois}", { mois: moisLong(`${mois}-01`) }) }, { valeur: "tout", libelle: tr("Tous les mois") }], onchange: (v) => naviguer(adresse({ onglet, extra: { tout: v ? 1 : "", ...(onglet === "du" ? { partenaire: a.params.get("partenaire") } : {}) } })) }).noeud
    : null;
  if (periode) periode.classList.add("compta-periode");
  // Le nom de l'entreprise au-dessus de son bloc, dès que l'écran pourrait en montrer une autre.
  const nommer = acces.length > 1 && !entite;
  return [periode, ...blocs.map((b) => (nommer ? h("section", { class: "compta-bloc-entreprise", "data-vise": a.params.get("vers") === b.id ? "1" : null, "aria-label": contexteEntreprise(b.id).nom() }, h("h2", { class: "compta-nom" }, contexteEntreprise(b.id).nom()), b.vue) : b.vue))].filter(Boolean);
}
