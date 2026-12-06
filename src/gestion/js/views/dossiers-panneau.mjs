import { etat, peut, nomClient, modeTaxi } from "../etat.mjs";
import { h, icone, vider } from "../ui.mjs";
import { formatMontant, formatDate, totaux } from "../calc.mjs";
import { pastille, voyageTexte } from "./commun.mjs";
import { numerosClient } from "../client-calc.mjs";
import { margeDocument } from "../partenaires-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { totauxListe } from "../dossiers-liste-calc.mjs";

// Panneau de détail à droite de la liste des dossiers (refonte, D13), au bureau seulement : le résumé d'un dossier sans quitter la liste,
// avec précédent et suivant dans l'ordre de la liste affichée. Chargé à la demande par views/dossiers.mjs (budget du premier écran).
// Ce que le panneau montre est ce que la fiche montre déjà à la même personne : les montants seulement avec « finances.voir », la marge
// seulement avec « partenaires.nets », jamais un net.

const dernierDoc = (documents, type) => documents.filter((d) => d.type === type).sort((a, b) => (a.date_emission < b.date_emission ? 1 : -1))[0] || null;

function ligneArgent(libelle, valeur, classe = "") {
  return h("div", { class: classe }, h("dt", null, libelle), h("dd", null, valeur));
}

function blocArgent(r) {
  if (!peut("finances.voir") || !r.total) return null;
  const annule = r.statut === "annule";
  const lignes = [ligneArgent(tr("Total"), formatMontant(r.total, r.devise))];
  if (r.recu > 0) lignes.push(ligneArgent(tr("Reçu"), formatMontant(r.recu, r.devise)));
  if (!annule && r.reste > 0) lignes.push(ligneArgent(tr("Reste à encaisser"), formatMontant(r.reste, r.devise), "pd-reste"));
  if (!annule && r.surPlace > 0) lignes.push(ligneArgent(tr("À payer sur place"), formatMontant(r.surPlace, r.devise)));
  // Même règle que la fiche : le document qui fait foi (facture, sinon devis) moins les nets connus de ses lignes.
  const doc = dernierDoc(r.documents, "facture") || dernierDoc(r.documents, "devis");
  if (!annule && doc && peut("partenaires.nets")) {
    const m = margeDocument(doc.contenu, totaux(doc.contenu).net);
    if (m && m.avecNet) lignes.push(ligneArgent(tr("Marge"), formatMontant(m.marge, r.devise)));
  }
  return h("dl", { class: "pd-argent" }, lignes);
}

function blocContact(r) {
  const c = r.client;
  const n = c ? numerosClient(c.telephone) : { appel: "", whatsapp: "" };
  if (!n.appel && !n.whatsapp) return h("p", { class: "aide pd-sans-numero" }, tr("Pas de numéro de téléphone pour ce client."));
  const nom = nomClient(c);
  return h(
    "div",
    { class: "pd-contact" },
    n.appel ? h("a", { class: "bouton secondaire avec-icone", href: `tel:${n.appel}`, "aria-label": tr("Appeler {nom}", { nom }) }, icone("telephone", 18), tr("Appeler")) : null,
    n.whatsapp ? h("a", { class: "bouton secondaire avec-icone", href: `https://wa.me/${n.whatsapp}`, target: "_blank", rel: "noopener", "aria-label": tr("Écrire à {nom} sur WhatsApp", { nom }) }, icone("whatsapp", 18), tr("WhatsApp")) : null
  );
}

// Les services du dossier, par date : ce qui est prévu et où. Sans réservation (Agence : voyage, devis), les dates du dossier.
function blocServices(r) {
  const services = etat.db.reservations
    .filter((x) => x.dossier_id === r.dossier.id && x.statut !== "annule")
    .sort((a, b) => (a.date_service || "9999").localeCompare(b.date_service || "9999") || (a.heure_pickup || "").localeCompare(b.heure_pickup || ""));
  if (!services.length) {
    const d = r.dossier;
    const dates = [d.date_depart ? tr("Départ {date}", { date: formatDate(d.date_depart) }) : "", d.date_retour ? tr("Retour {date}", { date: formatDate(d.date_retour) }) : ""].filter(Boolean).join(" · ");
    return h("section", { class: "pd-section" }, h("h3", null, tr("Voyage")), h("p", null, voyageTexte(d.bandeau, d.pays) || "—"), dates ? h("p", { class: "aide" }, dates) : null);
  }
  const titre = modeTaxi() ? pluriel(services.length, N_("Course"), N_("Courses")) : pluriel(services.length, N_("Service"), N_("Services"));
  return h(
    "section",
    { class: "pd-section" },
    h("h3", null, titre),
    h(
      "ul",
      { class: "pd-services" },
      services.slice(0, 8).map((s) =>
        h(
          "li",
          null,
          h("span", { class: "pd-quand" }, s.date_service ? formatDate(s.date_service) : tr("Date à fixer"), s.heure_pickup ? ` · ${s.heure_pickup}` : ""),
          h("span", { class: "pd-quoi" }, s.libelle || "—"),
          s.lieu_pickup ? h("span", { class: "aide" }, s.lieu_pickup) : null
        )
      ),
      services.length > 8 ? h("li", { class: "aide" }, tr("et {n} autres, dans la fiche.", { n: services.length - 8 })) : null
    )
  );
}

// `resume` : le résumé du dossier choisi ; `rang` / `sur` : sa place dans la liste affichée ; `voisin(sens)`, `fermer()` : les gestes.
// `precedent` / `suivant` : faux au bout de la liste (le bouton se grise).
export function panneauDossier({ resume: r, rang, sur, precedent, suivant, voisin, fermer }) {
  const nom = nomClient(r.client);
  const bouton = (sens, libelle, actif, icone_) =>
    h("button", { type: "button", class: "bouton-icone pd-voisin", "aria-label": libelle, title: libelle, disabled: !actif, onclick: () => voisin(sens) }, icone_);
  const racine = h(
    "aside",
    { class: "panneau-dossier", "aria-label": tr("Détail du dossier {nom}", { nom }), tabindex: "-1" },
    h(
      "div",
      { class: "pd-barre" },
      h("span", { class: "pd-nav" }, bouton(-1, tr("Dossier précédent"), precedent, icone("chevron", 18)), bouton(1, tr("Dossier suivant"), suivant, icone("chevron", 18)), h("span", { class: "doux num", role: "status" }, tr("{rang} sur {sur}", { rang, sur }))),
      h("span", { class: "pd-actions" }, h("a", { class: "bouton secondaire petit", href: `#/dossier/${r.dossier.id}` }, tr("Ouvrir la fiche")), h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Fermer le détail"), title: tr("Fermer le détail"), onclick: fermer }, icone("fermer", 18)))
    ),
    h(
      "div",
      { class: "pd-corps" },
      h("h2", null, nom),
      h("p", { class: "pd-ref" }, h("span", { class: "ref" }, r.dossier.ref), pastille(r.statut)),
      blocContact(r),
      blocArgent(r),
      blocServices(r),
      r.dossier.notes ? h("section", { class: "pd-section" }, h("h3", null, tr("Notes")), h("p", { class: "pd-notes" }, r.dossier.notes)) : null
    )
  );
  return racine;
}

// Pied de liste (D16) : le nombre de dossiers et, pour qui voit les montants, les totaux de TOUTE la liste filtrée, par devise.
export function piedDeListe(lignes) {
  const sommes = peut("finances.voir") ? totauxListe(lignes) : [];
  const exclus = lignes.filter((r) => r.statut === "annule" || r.statut === "sans_suite").length;
  return h(
    "div",
    { class: "pied-liste", role: "status" },
    h("strong", null, pluriel(lignes.length, N_("{n} dossier"), N_("{n} dossiers"))),
    ...sommes.map((x) => h("span", { class: "pied-somme" }, tr("Total {montant}", { montant: formatMontant(x.total, x.devise) }), x.reste > 0 ? h("span", { class: "pied-reste" }, tr("dont à encaisser {montant}", { montant: formatMontant(x.reste, x.devise) })) : null)),
    sommes.length && exclus ? h("span", { class: "aide" }, tr("Sans les dossiers annulés ou sans suite.")) : null
  );
}

// Le geste du panneau pour une visite de la liste : choix d'une ligne (clic, Entrée), voisins, fermeture (Échap), pied de liste.
// `limite()` / `rallonger(v)` : le nombre de lignes affichées, qu'on prolonge quand le voisin est au-delà de la page.
export function piloter({ zone, zonePanneau, filtre, bureau, limite, rallonger, page }) {
  let lignes = [];
  let premier = true;
  let clavier = false;
  const ligneDe = (id) => zone.querySelector(`tr[data-dossier="${CSS.escape(String(id))}"]`);
  function montrer() {
    const r = bureau.matches && filtre.sel ? lignes.find((x) => x.dossier.id === filtre.sel) : null;
    zone.classList.toggle("avec-panneau", !!r);
    zone.querySelectorAll("tr[data-dossier]").forEach((ligne) => {
      const choisi = !!r && ligne.dataset.dossier === String(filtre.sel);
      ligne.classList.toggle("ligne-choisie", choisi);
      if (choisi) ligne.setAttribute("aria-current", "true");
      else ligne.removeAttribute("aria-current");
      // Une ligne se choisit au clavier là où le panneau existe seulement.
      if (bureau.matches) ligne.tabIndex = 0;
      else ligne.removeAttribute("tabindex");
    });
    // Un pas « Suivant » ou « Précédent » refait le panneau : le focus revient sur le même bouton, sinon sur le panneau.
    const reprise = [...zonePanneau.querySelectorAll(".pd-voisin")].indexOf(document.activeElement);
    vider(zonePanneau);
    if (!r) return;
    const ids = lignes.map((x) => x.dossier.id);
    const rang = ids.indexOf(r.dossier.id);
    const panneau = panneauDossier({ resume: r, rang: rang + 1, sur: ids.length, precedent: rang > 0, suivant: rang < ids.length - 1, voisin: (sens) => ids[rang + sens] && choisir(ids[rang + sens]), fermer });
    zonePanneau.append(panneau);
    if (clavier || reprise >= 0) {
      const bouton = reprise >= 0 ? panneau.querySelectorAll(".pd-voisin")[reprise] : null;
      (bouton && !bouton.disabled ? bouton : panneau).focus();
    }
    clavier = false;
  }
  function fermer() {
    const ligne = ligneDe(filtre.sel);
    filtre.sel = "";
    montrer();
    if (ligne) ligne.focus();
  }
  function choisir(id) {
    filtre.sel = id;
    // Le voisin peut être au-delà de la page affichée : on la prolonge pour que la ligne choisie se voie dans la liste.
    const rang = lignes.findIndex((x) => x.dossier.id === id);
    if (rang >= limite()) return rallonger(Math.ceil((rang + 1) / page) * page);
    montrer();
    const ligne = ligneDe(id);
    if (ligne) ligne.scrollIntoView({ block: "nearest" });
  }
  // Un seul écouteur par type pour toutes les lignes. Les cases, liens et boutons d'une ligne gardent leur geste ; le nom du client ouvre
  // le panneau (clic simple), la fiche s'ouvre par « Ouvrir la fiche » ou Ctrl/Cmd + clic.
  const surZone = (e) => {
    if (e.key === "Escape") return filtre.sel ? fermer() : undefined;
    const ligne = bureau.matches ? e.target.closest("tr[data-dossier]") : null;
    if (!ligne) return;
    const id = ligne.dataset.dossier;
    if (e.type === "keydown") {
      if (e.target !== ligne || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      clavier = true;
      return choisir(id);
    }
    if (e.target.closest("td a[href^='#/dossier/']") && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) {
      e.preventDefault();
      return choisir(id);
    }
    if (!e.target.closest("a, button, input, label, select")) choisir(id);
  };
  zone.addEventListener("click", surZone);
  zone.addEventListener("keydown", surZone);
  return {
    maj(nouvelles, pied) {
      lignes = nouvelles;
      if (pied) pied.replaceChildren(piedDeListe(lignes));
      // Le dossier du panneau ne reste ouvert que s'il est encore dans la liste (une autre recherche, un autre onglet).
      if (filtre.sel && !lignes.some((r) => r.dossier.id === filtre.sel)) filtre.sel = "";
      montrer();
      // De retour de la fiche, la ligne gardée reprend sa place à l'écran.
      if (premier && filtre.sel) { const ligne = ligneDe(filtre.sel); if (ligne) ligne.scrollIntoView({ block: "nearest" }); }
      premier = false;
    },
  };
}
