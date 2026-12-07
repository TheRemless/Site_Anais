import { etat, peut, nomClient, resumeDossier, chargerDossier, modeTaxi } from "../etat.mjs";
import { h, icone, vider, toast, ajouter } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { feuilleFiche } from "./fiche-feuille.mjs";

// Panneau de droite de la liste des dossiers (bureau, 1240 px et plus) : la fiche elle-même, en colonne (views/dossier.mjs, vuePanneau), pour
// tout faire sans quitter la liste. Les gestes, les droits, les différences entre entreprises et les calculs d'argent sont ceux de la fiche :
// rien n'est recopié ici. Le panneau est posé PAR-DESSUS la droite du tableau : aucune ligne ne bouge quand il s'ouvre.
// Chargé à la demande par views/dossiers.mjs (budget du premier écran).
//
// Gestes sur les lignes (onglets « Dossiers » et « Par date ») : un clic montre le dossier, un second clic (ou un double-clic, ou Entrée) ouvre la
// fiche ; Cmd ou Ctrl + clic l'ouvre dans un nouvel onglet ; ↑ et ↓ passent à la ligne voisine ; Échap ferme le panneau. Au clavier, Entrée sur
// une ligne met le focus dans le panneau, une seconde Entrée ouvre la fiche.
// Sous 1240 px il n'y a pas de panneau : un clic sur la ligne ouvre la fiche.

const cheminFiche = (id) => `#/dossier/${id}`;
const nouvelOnglet = (id) => window.open(`${location.pathname}${location.search}${cheminFiche(id)}`, "_blank", "noopener");

async function copier(texte, fait) {
  try {
    await navigator.clipboard.writeText(texte);
    toast(fait);
  } catch {
    toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true);
  }
}
const boutonCopier = (texte, libelle, fait) => h("button", { type: "button", class: "pd-copier", "aria-label": libelle, title: libelle, onclick: () => copier(texte, fait) }, icone("copier", 16));

// La colonne : barre collée (précédent, suivant, ouvrir, « … », fermer), qui et comment le joindre, l'argent et la prochaine étape, les
// onglets de la fiche (services, documents, paiements, tâches, historique), puis la note et les coordonnées.
function composer(p, nav) {
  const { dossier: d, client } = p;
  const [titre, sousTitre, lie] = p.tete;
  // La référence se copie d'un geste, à côté d'elle.
  const ref = sousTitre.querySelector(".num");
  if (ref) ref.after(boutonCopier(d.ref, tr("Copier la référence"), tr("Référence copiée.")));
  const email = (client.email || "").trim();
  if (email) {
    const bouton = h("a", { class: "bouton secondaire pd-email", href: `mailto:${email}` }, tr("E-mail"));
    const sans = p.contact.querySelector(".f-sans-numero");
    if (sans) sans.before(bouton);
    else p.contact.append(bouton);
  }
  // Le numéro et l'adresse du client, copiables, au même endroit.
  const blocClient = p.rail.querySelector(".f-client");
  if (blocClient) {
    blocClient.remove();
    const numero = blocClient.querySelector("p");
    if (client.telephone && numero) numero.append(" ", boutonCopier(client.telephone, tr("Copier le numéro"), tr("Numéro copié.")));
    if (email) numero.after(h("p", { class: "pd-adresse" }, h("a", { href: `mailto:${email}` }, email), " ", boutonCopier(email, tr("Copier l'adresse e-mail"), tr("Adresse copiée."))));
  }
  // La note : son nom suffit à l'écran, la précision passe dans le champ.
  const saisie = p.notes && p.notes.querySelector("textarea");
  if (saisie) (saisie.rows = 2), (saisie.placeholder = tr("Visibles seulement ici, jamais sur les documents"));
  const fleche = (sens, libelle, id) => h("button", { type: "button", class: "bouton-icone pd-voisin", "aria-label": libelle, title: libelle, disabled: !id, "data-sens": String(sens), onclick: () => nav.voisin(sens) }, icone("chevron", 18));
  const racine = h(
    "aside",
    { class: `panneau-dossier fiche-dossier f-panneau${p.classe}`, "aria-label": tr("Détail du dossier {nom}", { nom: nomClient(client) }), tabindex: "-1", "data-dossier-panneau": d.id }
  );
  ajouter(racine, [
    barre(nav, fleche, p.menu, d.id),
    h(
      "div",
      { class: "pd-corps" },
      h("div", { class: "pd-tete" }, titre, sousTitre, lie, nav.rang ? null : h("p", { class: "pd-hors", role: "status" }, tr("Ce dossier ne fait plus partie du filtre affiché."))),
      p.contact,
      p.avant,
      p.rail,
      p.groupes,
      p.notes,
      blocClient ? h("div", { class: "pd-client" }, blocClient) : null
    ),
  ]);
  return racine;
}

function barre(nav, fleche, menu, id) {
  return h(
    "div",
    { class: "pd-barre" },
    h("span", { class: "pd-nav" }, fleche(-1, tr("Dossier précédent"), nav.precedent), fleche(1, tr("Dossier suivant"), nav.suivant), nav.rang ? h("span", { class: "doux num", role: "status", "aria-label": tr("{rang} sur {sur}", { rang: nav.rang, sur: nav.sur }) }, `${nav.rang} / ${nav.sur}`) : null),
    h(
      "span",
      { class: "pd-actions" },
      h("a", { class: "bouton secondaire petit pd-ouvrir", href: cheminFiche(id), title: tr("Entrée ou second clic sur la ligne") }, modeTaxi() ? tr("Ouvrir la course") : tr("Ouvrir la fiche")),
      menu,
      h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Fermer le détail"), title: tr("Fermer le détail (Échap)"), onclick: nav.fermer }, icone("fermer", 18))
    )
  );
}

// Ce qui reste à l'écran pendant la lecture du dossier : le nom de la ligne choisie, jamais les boutons d'un autre client.
function attente(nom, nav, id, erreur = null, reessayer = null) {
  const fleche = (sens, libelle, voisin) => h("button", { type: "button", class: "bouton-icone pd-voisin", "aria-label": libelle, title: libelle, disabled: !voisin, "data-sens": String(sens), onclick: () => nav.voisin(sens) }, icone("chevron", 18));
  return h(
    "aside",
    { class: "panneau-dossier fiche-dossier f-panneau", "aria-label": tr("Détail du dossier {nom}", { nom }), tabindex: "-1", "aria-busy": erreur ? "false" : "true" },
    barre(nav, fleche, null, id),
    h("div", { class: "pd-corps" }, h("h2", { class: "f-titre" }, nom), erreur ? h("div", { class: "pd-erreur", role: "alert" }, h("p", null, tr("Ce dossier n'a pas pu être lu : {message}", { message: erreur })), h("button", { type: "button", class: "secondaire", onclick: reessayer }, tr("Réessayer"))) : h("p", { class: "doux", role: "status" }, tr("Chargement…")))
  );
}

// Les gestes qu'un lien de la liste peut lancer : ceux qui ouvrent une fenêtre. « Créer la facture » écrit tout de suite : il reste à toucher
// dans le panneau.
const GESTES_A_FENETRE = ["paiement", "rembourser", "voucher", "envoyer", "renvoyer", "accepter"];
// Un panneau gardé à l'écran n'est rendu qu'à la même personne, avec les mêmes droits sur l'argent.
const pourQui = () => `${(etat.session || {}).id}|${(etat.moi || {}).user_id}|${etat.entiteId}|${peut("finances.voir")}|${peut("partenaires.nets")}`;

// Le dernier panneau dessiné : un geste (paiement, voucher, note) redessine tout l'écran, le panneau du même dossier reste alors en place,
// inerte, jusqu'à ce que le neuf soit prêt, à la même hauteur de défilement.
let dernier = null;

// `limite()` / `rallonger(v)` : le nombre de lignes affichées, qu'on prolonge quand le voisin est au-delà de la page.
export function piloter({ zone, zonePanneau, filtre, bureau, limite, rallonger, page }) {
  let lignes = [];
  let premier = true;
  let jeton = 0;
  // Le dossier affiché ou en cours de lecture : une recherche ou un filtre qui le garde ne le relit pas.
  let demande = "";
  // Les écouteurs posés sur la page partent avec l'écran : une fois vu à l'écran puis retiré, plus rien ne reste branché.
  let vu = false;
  const parti = () => (zone.isConnected ? !(vu = true) : (vu && detacher(), true));
  const lignesDom = () => [...zone.querySelectorAll("tr[data-dossier]")];
  const ligneDe = (id, service = "") => (service && zone.querySelector(`tr[data-service="${CSS.escape(service)}"]`)) || zone.querySelector(`tr[data-dossier="${CSS.escape(String(id))}"]`);
  const ouvert = () => !!(bureau.matches && filtre.sel);
  const filtreCourant = () => `${filtre.onglet}|${filtre.q}`;

  function marquer() {
    const choisie = ouvert() ? ligneDe(filtre.sel, filtre.service) : null;
    for (const ligne of lignesDom()) {
      const choisi = ligne === choisie;
      ligne.classList.toggle("ligne-choisie", choisi);
      if (choisi) ligne.setAttribute("aria-current", "true");
      else ligne.removeAttribute("aria-current");
      ligne.tabIndex = 0;
    }
  }

  // Le panneau commence au haut du tableau (le titre, la recherche et les filtres restent entiers) et monte avec le défilement.
  function placer() {
    if (parti()) return;
    const corps = zone.querySelector(".lst-corps");
    if (corps && ouvert()) zonePanneau.style.setProperty("--pd-haut", `${Math.max(0, Math.round(corps.getBoundingClientRect().top))}px`);
  }

  const navigation = () => {
    const ids = lignes.map((x) => x.dossier.id);
    const rang = ids.indexOf(filtre.sel);
    const voisinId = (sens) => (rang < 0 ? (sens > 0 ? ids[0] : null) : ids[rang + sens] || null);
    return { rang: rang + 1, sur: ids.length, precedent: voisinId(-1), suivant: voisinId(1), voisin: aller, fermer };
  };
  // « Précédent » et « suivant » se lisent au moment du clic, dans la liste du moment.
  const aller = (sens) => {
    const ids = lignes.map((x) => x.dossier.id);
    const rang = ids.indexOf(filtre.sel);
    const id = rang < 0 ? (sens > 0 ? ids[0] : null) : ids[rang + sens];
    if (id) choisir(id, { bouton: sens });
  };

  function montrer({ geste = "", service = "", bouton = 0, clavier = false } = {}) {
    zone.classList.toggle("avec-panneau", ouvert());
    marquer();
    if (!ouvert()) {
      jeton++;
      demande = "";
      dernier = null;
      vider(zonePanneau);
      return;
    }
    const id = filtre.sel;
    const r = lignes.find((x) => x.dossier.id === id) || resumeDossier(id);
    if (!r) {
      filtre.sel = "";
      return montrer();
    }
    placer();
    const moi = ++jeton;
    demande = id;
    const meme = dernier && dernier.id === id && dernier.pour === pourQui() ? dernier : null;
    const defile = meme ? (zonePanneau.firstElementChild || meme.noeud).scrollTop || meme.defile : 0;
    if (meme) {
      meme.noeud.inert = true;
      zonePanneau.replaceChildren(meme.noeud);
      meme.noeud.scrollTop = defile;
    } else zonePanneau.replaceChildren(attente(nomClient(r.client), navigation(), id));
    if (clavier) zonePanneau.firstElementChild.focus({ preventScroll: true });
    Promise.all([import("./dossier.mjs"), chargerDossier(id), feuilleFiche()]).then(
      ([m]) => {
        // Une autre ligne choisie entre-temps, ou l'écran quitté : ce dossier-là ne s'affiche plus.
        if (moi !== jeton || !zonePanneau.isConnected) return;
        // Le focus resté dans le panneau (clavier, « précédent » et « suivant ») y revient une fois le neuf posé.
        const actif = zonePanneau.contains(document.activeElement) ? document.activeElement : null;
        const avaitFocus = !!actif || (clavier && document.activeElement === document.body);
        // La flèche tenue (« précédent » ou « suivant »), même posée pendant le chargement, garde le focus.
        const sens = (actif && actif.dataset.sens) || (bouton ? String(bouton) : "");
        // L'ancien d'abord retiré : deux fois les mêmes identifiants de champs dans la page ferait écrire dans le mauvais.
        vider(zonePanneau);
        const noeud = m.vuePanneau(id, (pieces) => composer(pieces, navigation()));
        zonePanneau.append(noeud);
        noeud.scrollTop = defile;
        dernier = { id, noeud, defile, pour: pourQui() };
        noeud.addEventListener("scroll", () => dernier && dernier.noeud === noeud && (dernier.defile = noeud.scrollTop), { passive: true });
        if (sens) (noeud.querySelector(`.pd-voisin[data-sens="${sens}"]:not([disabled])`) || noeud).focus({ preventScroll: true });
        else if (avaitFocus) noeud.focus({ preventScroll: true });
        if (service) viserService(noeud, service, geste === "service");
        else if (GESTES_A_FENETRE.includes(geste)) {
          // Le geste choisi dans la colonne « Prochaine étape » : lancé seulement si la fiche propose bien le même (elle relit tout le dossier).
          const b = noeud.querySelector(`.f-rail [data-geste="${geste}"]`);
          if (b) b.click();
        }
      },
      (err) => {
        if (moi !== jeton || !zonePanneau.isConnected) return;
        demande = "";
        dernier = null;
        zonePanneau.replaceChildren(attente(nomClient(r.client), navigation(), id, err.message, () => montrer()));
      }
    );
  }

  // La liste a changé autour du même dossier : seuls la ligne marquée, le rang et les flèches se mettent à jour.
  function rafraichirNav() {
    marquer();
    const nav = navigation();
    const p = zonePanneau.firstElementChild;
    if (!p) return;
    for (const b of p.querySelectorAll(".pd-voisin")) b.disabled = !(b.dataset.sens === "1" ? nav.suivant : nav.precedent);
    // Les flèches gardent le geste du panneau déjà posé : elles relisent la liste du moment.
    const rang = p.querySelector(".pd-nav .num");
    if (rang) rang.textContent = nav.rang ? `${nav.rang} / ${nav.sur}` : "";
    if (rang) rang.setAttribute("aria-label", nav.rang ? tr("{rang} sur {sur}", { rang: nav.rang, sur: nav.sur }) : "");
  }

  // « Par date » : le service de la ligne choisie se voit dans le panneau ; « À envoyer » ouvre son envoi.
  function viserService(noeud, service, envoyer) {
    const ligne = noeud.querySelector(`.f-svc-ligne[data-reservation="${CSS.escape(service)}"]`);
    if (!ligne) return;
    const onglet = noeud.querySelector("#f-onglet-services");
    if (onglet) onglet.click();
    ligne.classList.add("service-vise");
    ligne.scrollIntoView({ block: "nearest" });
    const b = envoyer ? ligne.querySelector(".svc-envoyer") : null;
    if (b) b.click();
  }

  function fermer() {
    const ligne = ligneDe(filtre.sel, filtre.service);
    filtre.sel = "";
    filtre.service = "";
    montrer();
    if (ligne) ligne.focus();
  }

  function choisir(id, { service = "", geste = "", bouton = 0, clavier = false } = {}) {
    filtre.sel = id;
    filtre.service = service;
    filtre.selFiltre = filtreCourant();
    // Le voisin peut être au-delà de la page affichée : on la prolonge pour que la ligne choisie se voie dans la liste.
    const rang = lignes.findIndex((x) => x.dossier.id === id);
    if (!ligneDe(id) && rang >= limite()) rallonger(Math.ceil((rang + 1) / page) * page);
    montrer({ geste, service, bouton, clavier });
    const ligne = ligneDe(id, service);
    if (ligne) ligne.scrollIntoView({ block: "nearest" });
  }

  // Un seul écouteur pour toutes les lignes. Les cases, boutons et contacts d'une ligne gardent leur geste, les autres liens aussi.
  function surClic(e) {
    const ligne = e.target.closest("tr[data-dossier]");
    if (!ligne || e.defaultPrevented || (e.type === "auxclick" && e.button !== 1)) return;
    if (e.target.closest("button, input, label, select, .lst-contact")) return;
    const id = ligne.dataset.dossier;
    const lien = e.target.closest("a");
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
      if (!lien) (e.preventDefault(), nouvelOnglet(id));
      return;
    }
    const geste = (lien && lien.dataset.etape) || "";
    const href = lien ? lien.getAttribute("href") : "";
    if (lien && !geste && href !== cheminFiche(id)) return;
    if (!bureau.matches) {
      if (!lien) location.hash = cheminFiche(id);
      return;
    }
    const service = ligne.dataset.service || "";
    // Second clic sur la ligne choisie : la fiche (le lien du nom y va de lui-même).
    if (!geste && ligne.classList.contains("ligne-choisie")) {
      if (!lien) location.hash = cheminFiche(id);
      return;
    }
    e.preventDefault();
    choisir(id, { service, geste });
  }

  function surTouche(e) {
    if (parti()) return;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector(".modal-fond, .f-menu")) return;
    const cible = e.target instanceof Element ? e.target : document.body;
    const ligne = cible.matches("tr[data-dossier]") && zone.contains(cible) ? cible : null;
    const dansPanneau = cible.matches(".panneau-dossier");
    if (e.key === "Escape") {
      if (!ouvert() || (cible !== document.body && !zone.contains(cible))) return;
      // Dans un champ du panneau, Échap quitte d'abord le champ (la note s'enregistre), un second ferme.
      if (cible.matches("input, textarea, select")) return zonePanneau.contains(cible) ? cible.blur() : undefined;
      return fermer();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!(ligne || dansPanneau || (cible === document.body && ouvert()))) return;
      const toutes = lignesDom();
      const depart = ligne || (ouvert() ? ligneDe(filtre.sel, filtre.service) : null);
      const suivante = toutes[toutes.indexOf(depart) + (e.key === "ArrowDown" ? 1 : -1)];
      e.preventDefault();
      if (!suivante) return;
      if (ouvert()) choisir(suivante.dataset.dossier, { service: suivante.dataset.service || "" });
      suivante.focus({ preventScroll: true });
      suivante.scrollIntoView({ block: "nearest" });
      return;
    }
    if (dansPanneau && e.key === "Enter" && ouvert()) return void (e.preventDefault(), (location.hash = cheminFiche(filtre.sel)));
    if (!ligne || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    const id = ligne.dataset.dossier;
    if (e.key === "Enter" && (!bureau.matches || ligne.classList.contains("ligne-choisie"))) return void (location.hash = cheminFiche(id));
    if (bureau.matches) choisir(id, { service: ligne.dataset.service || "", clavier: true });
  }

  function detacher() {
    document.removeEventListener("keydown", surTouche);
    window.removeEventListener("scroll", placer);
    window.removeEventListener("resize", placer);
  }
  zone.addEventListener("click", surClic);
  zone.addEventListener("auxclick", surClic);
  document.addEventListener("keydown", surTouche);
  window.addEventListener("scroll", placer, { passive: true });
  window.addEventListener("resize", placer, { passive: true });

  return {
    maj(nouvelles) {
      lignes = nouvelles;
      // Une autre recherche ou un autre filtre ferme un dossier qui n'y est plus. Au redessin après un geste (payé : il quitte « À encaisser »)
      // ou au retour de la fiche, sous le même filtre, il reste ouvert.
      if (filtre.sel && !lignes.some((r) => r.dossier.id === filtre.sel) && !(premier && filtre.selFiltre === filtreCourant() && peut("dossiers.lire") && resumeDossier(filtre.sel))) {
        filtre.sel = "";
        filtre.service = "";
      }
      if (ouvert() && demande === filtre.sel) rafraichirNav();
      else montrer();
      // De retour de la fiche, la ligne gardée reprend sa place à l'écran ; le tableau n'est posé qu'après ce tour.
      if (premier && filtre.sel) { const ligne = ligneDe(filtre.sel, filtre.service); if (ligne) ligne.scrollIntoView({ block: "nearest" }); }
      premier = false;
      requestAnimationFrame(placer);
    },
  };
}
