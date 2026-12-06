import { etat, resumes, inserer, modifier, nomClient, naviguer, reglages, peut, equipe, modeExcursions, modeTaxi, numeroSuivant, moduleActif, clientParId, thaiPresent } from "../etat.mjs";
import { nouveauDossierExcursions } from "./nouveau-excursions.mjs";
import { boutonAssistant } from "./commun.mjs";
import { h, champ, vider, toast, erreurChamp } from "../ui.mjs";
import { identiteDepuisSaisie, verifierNouveauClient, messageTelephone } from "../client-calc.mjs";
import { formatMontant, formatDate, aujourdhui, nouvelleRef, sequenceRef, refDepuisNumero, periodeTexte, STATUTS } from "../calc.mjs";
import { CONTENU_DEFAUT } from "../defauts.mjs";
import { langueDocuments } from "../documents-reglages-calc.mjs";
import { pastille, vide, voyageTexte, cartes, sousTitreDossier, barreFiltres } from "./commun.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { filtreDeLEntite, filtreDepuisAdresse, adresseListe } from "../filtre-entite-calc.mjs";
import { motsRecherche, fondDeRecherche, dossierCorrespond, totauxListe, voisinDansListe } from "../dossiers-recherche-calc.mjs";
import { chargerListesCss } from "./listes-css.mjs";

const ONGLETS = [
  ["cours", N_("En cours"), ["brouillon", "devis_envoye", "accepte", "acompte"]],
  ["soldes", N_("Soldés"), ["solde", "sur_place"]],
  ["annules", N_("Annulés"), ["annule"]],
  ["sans_suite", N_("Sans suite"), ["sans_suite"]],
  ["encaisser", N_("À encaisser"), ["accepte", "acompte"]],
  ["attente", N_("Devis en attente"), ["devis_envoye"]],
  ["tous", N_("Tous"), Object.keys(STATUTS)],
];
// Taxi : tout est payé au chauffeur, chaque dossier serait « soldé ». On range les courses par date plutôt que par paiement.
const finCourse = (r) => r.dossier.date_retour || r.dossier.date_depart || null;
const ONGLETS_TAXI = [
  ["cours", N_("À venir"), (r, ajd) => r.statut !== "annule" && (!finCourse(r) || finCourse(r) >= ajd)],
  ["passees", N_("Passées"), (r, ajd) => r.statut !== "annule" && !!finCourse(r) && finCourse(r) < ajd],
  ["annules", N_("Annulés"), (r) => r.statut === "annule"],
  ["tous", N_("Tous"), () => true],
];
// Secret (excursions sans taxi) n'a ni devis ni dossier classé sans suite : ces deux onglets n'y existent pas.
const ongletsActifs = () => (modeTaxi() ? ONGLETS_TAXI : modeExcursions() ? ONGLETS.filter(([cle]) => cle !== "attente" && cle !== "sans_suite") : ONGLETS);

const TRIS = [
  ["recents", N_("Plus récents")],
  ["depart", N_("Départ le plus proche")],
  ["reste", N_("Reste à encaisser")],
  ["client", N_("Client (A à Z)")],
];
// Ordre des dossiers : sans date de départ ou sans reste, ils passent après les autres.
const COMPARE = {
  recents: (a, b) => (a.dossier.created_at < b.dossier.created_at ? 1 : -1),
  depart: (a, b) => (a.dossier.date_depart || "9999").localeCompare(b.dossier.date_depart || "9999") || COMPARE.recents(a, b),
  reste: (a, b) => (b.reste > 0 ? b.reste : 0) - (a.reste > 0 ? a.reste : 0) || COMPARE.recents(a, b),
  client: (a, b) => nomClient(a.client).localeCompare(nomClient(b.client)) || COMPARE.recents(a, b),
};

// Valeurs enregistrées en français dans les réglages (civilités, nom du champ « pays ») : on traduit seulement l'affichage.
const _AFFICHAGE = [N_("Madame"), N_("Monsieur"), N_("Mademoiselle"), N_("Pays"), N_("Service"), N_("Trajet")];

// Un filtre par entreprise : la recherche et l'onglet d'Agence ne suivent pas dans Excursions (audit mobile du 26.11.2026).
// `sel` : le dossier ouvert dans le panneau de détail du bureau, gardé pour le retour depuis la fiche (D13).
const FILTRE_DEFAUT = { onglet: "cours", q: "", tri: "recents", sel: "" };
// Le panneau de détail ne s'ouvre que là où la place le permet : liste et panneau côte à côte (D13).
const LARGEUR_PANNEAU = "(min-width: 1240px)";
const memoFiltres = new Map();
let filtre = FILTRE_DEFAUT;
const PAGE = 50;
// Dossiers cochés pour une action groupée (changer de responsable).
const selection = new Set();

export function listeDossiers() {
  selection.clear();
  chargerListesCss();
  filtre = filtreDeLEntite(memoFiltres, etat.entiteId, FILTRE_DEFAUT);
  // Un lien du tableau de bord ouvre directement le bon onglet (#/dossiers?onglet=encaisser) ; notre propre adresse rend l'onglet et le tri
  // de l'entreprise qui l'a écrite, sans toucher à la recherche (voir filtre-entite-calc.mjs).
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  // Un onglet d'une autre entreprise (« Soldés » de Secret) n'existe pas forcément ici : on revient au premier.
  if (!ongletsActifs().some(([k]) => k === filtre.onglet)) filtre.onglet = ongletsActifs()[0][0];
  Object.assign(filtre, filtreDepuisAdresse(params, etat.entiteId, { onglets: ongletsActifs().map(([k]) => k), tris: Object.keys(COMPARE) }));
  const corps = h("div");
  const groupee = peut("dossiers.ecrire");
  const barre = h("div", { class: "barre-selection", hidden: true });
  const majBarre = () => {
    barre.hidden = selection.size === 0;
    if (barre.hidden) return;
    const sel = h("select", { id: "attrib-resp", "aria-label": tr("Nouveau responsable") }, h("option", { value: "" }, tr("Choisir un responsable…")));
    equipe().then((gens) => gens.forEach((p) => sel.append(h("option", { value: p.user_id }, p.nom || p.email))));
    barre.replaceChildren(
      h("strong", null, pluriel(selection.size, N_("{n} dossier sélectionné"), N_("{n} dossiers sélectionnés"))),
      sel,
      h("button", { class: "principal petit", type: "button", onclick: async () => {
        if (!sel.value) return toast(tr("Choisissez d'abord un responsable."), true);
        let n = 0;
        for (const id of [...selection]) { try { await modifier("dossiers", id, { responsable_id: sel.value }); n++; } catch (err) { toast(tr("Un dossier n'a pas pu être modifié : {message}", { message: err.message }), true); } }
        selection.clear();
        toast(tr("Responsable changé pour {dossiers}.", { dossiers: pluriel(n, N_("dossier"), N_("dossiers")) }));
        majBarre();
        dessiner();
      } }, tr("Attribuer")),
      h("button", { class: "lien", type: "button", onclick: () => (selection.clear(), majBarre(), dessiner()) }, tr("Tout désélectionner"))
    );
  };
  const excursions = modeExcursions();
  const taxi = modeTaxi();
  let limite = PAGE;
  // Panneau de détail (D13) : au bureau seulement, chargé à la demande. Le dossier choisi est gardé dans le filtre de l'entreprise.
  const bureau = window.matchMedia(LARGEUR_PANNEAU);
  const zonePanneau = h("div", { class: "dossiers-panneau" });
  const zone = h("div", { class: "dossiers-zone" }, corps, zonePanneau);
  let jetonPanneau = 0;
  let lignesAffichees = [];
  const ligneDe = (id) => zone.querySelector(`tr[data-dossier="${CSS.escape(String(id))}"]`);
  async function majPanneau() {
    const jeton = ++jetonPanneau;
    const r = bureau.matches && filtre.sel ? lignesAffichees.find((x) => x.dossier.id === filtre.sel) : null;
    zone.classList.toggle("avec-panneau", !!r);
    zone.querySelectorAll("tr[data-dossier]").forEach((tr_) => { const choisi = !!r && tr_.dataset.dossier === String(filtre.sel); tr_.classList.toggle("ligne-choisie", choisi); if (choisi) tr_.setAttribute("aria-current", "true"); else tr_.removeAttribute("aria-current"); });
    if (!r) return void vider(zonePanneau);
    const { panneauDossier } = await import("./dossiers-panneau.mjs");
    if (jeton !== jetonPanneau) return;
    const ids = lignesAffichees.map((x) => x.dossier.id);
    const rang = ids.indexOf(r.dossier.id);
    vider(zonePanneau);
    zonePanneau.append(panneauDossier({ resume: r, rang: rang + 1, sur: ids.length, precedent: rang > 0, suivant: rang < ids.length - 1, voisin: (sens) => { const id = voisinDansListe(ids, r.dossier.id, sens); if (id) choisir(id, { garder: true }); }, fermer: () => { const ligne = ligneDe(r.dossier.id); filtre.sel = ""; majPanneau(); if (ligne) ligne.focus(); } }));
  }
  function choisir(id, { garder = false } = {}) {
    filtre.sel = id;
    // Le voisin peut être au-delà de la page affichée : on la prolonge pour que la ligne choisie se voie dans la liste.
    const rang = lignesAffichees.findIndex((x) => x.dossier.id === id);
    if (rang >= limite) { limite = Math.ceil((rang + 1) / PAGE) * PAGE; dessiner(); return; }
    majPanneau();
    if (garder) { const ligne = ligneDe(id); if (ligne) ligne.scrollIntoView({ block: "nearest" }); }
  }
  bureau.addEventListener("change", function surChangement() {
    if (!zone.isConnected) return bureau.removeEventListener("change", surChangement);
    dessiner();
  });
  // Les cases, liens et boutons d'une ligne gardent leur geste : seul le reste de la ligne ouvre le panneau.
  // Le nom du client ouvre le panneau (clic simple) ; la fiche s'ouvre par « Ouvrir la fiche », le double-clic ou Ctrl/Cmd + clic.
  const surLigne = (id) => (e) => {
    if (!bureau.matches) return;
    if (e.type === "click" && e.target.closest("td a[href^='#/dossier/']") && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) { e.preventDefault(); return choisir(id); }
    if (e.target.closest("a, button, input, label, select")) return;
    if (e.type === "keydown" && !(e.target === e.currentTarget && (e.key === "Enter" || e.key === " "))) return;
    if (e.type === "keydown") e.preventDefault();
    choisir(id);
  };

  // Pied de liste (D16) : le nombre de dossiers et, pour qui voit les montants, les totaux de TOUTE la liste filtrée, par devise.
  function piedDeListe(lignes) {
    const sommes = peut("finances.voir") ? totauxListe(lignes) : [];
    const exclus = lignes.filter((r) => r.statut === "annule" || r.statut === "sans_suite").length;
    return h(
      "div",
      { class: "pied-liste", role: "status" },
      h("strong", null, pluriel(lignes.length, N_("{n} dossier"), N_("{n} dossiers"))),
      ...sommes.map((t) => h("span", { class: "pied-somme" }, tr("Total {montant}", { montant: formatMontant(t.total, t.devise) }), t.reste > 0 ? h("span", { class: "pied-reste" }, tr("dont à encaisser {montant}", { montant: formatMontant(t.reste, t.devise) })) : null)),
      sommes.length && exclus ? h("span", { class: "aide" }, tr("Sans les dossiers annulés ou sans suite.")) : null
    );
  }

  function dessiner() {
    // Une recherche porte sur tous les dossiers : un dossier soldé ou annulé ne doit pas devenir introuvable parce qu'un autre onglet est ouvert.
    const onglet = ongletsActifs().find(([k]) => k === filtre.onglet) || ongletsActifs()[0];
    filtre.onglet = onglet[0];
    const ajd = aujourdhui();
    const garde = (r) => (typeof onglet[2] === "function" ? onglet[2](r, ajd) : onglet[2].includes(r.statut));
    // La recherche (D16) : les mots dans n'importe quel ordre, sur le nom, la référence, le pays, l'intitulé, les services, l'hôtel et le
    // téléphone (en chiffres : « 79 123 » retrouve « +41 79 123 45 67 »). Les services et l'hôtel ne se lisent qu'une fois par dessin.
    const mots = motsRecherche(filtre.q);
    const q = mots.length > 0;
    const parDossier = new Map();
    if (q) for (const x of etat.db.reservations) { if (!parDossier.has(x.dossier_id)) parDossier.set(x.dossier_id, []); parDossier.get(x.dossier_id).push(x); }
    const fond = (r) => {
      const rs = parDossier.get(r.dossier.id) || [];
      const avecLieux = excursions || taxi;
      const adresse = avecLieux && r.client && r.client.adresse ? String(r.client.adresse).split("\n")[0] : "";
      return fondDeRecherche({ nom: nomClient(r.client), ref: r.dossier.ref, pays: r.dossier.pays, bandeau: r.dossier.bandeau, services: rs.map((x) => x.libelle), hotels: avecLieux ? [adresse, ...rs.map((x) => x.lieu_pickup)] : [], telephones: [r.client && r.client.telephone] });
    };
    const lignes = resumes()
      .filter((r) => (q ? true : garde(r)))
      .filter((r) => !q || dossierCorrespond(fond(r), mots))
      .sort(COMPARE[filtre.tri]);
    lignesAffichees = lignes;
    // Le dossier du panneau ne reste ouvert que s'il est encore dans la liste (une autre recherche, un autre onglet).
    if (filtre.sel && !lignes.some((r) => r.dossier.id === filtre.sel)) filtre.sel = "";
    vider(corps);
    // Pendant une recherche, les puces ne filtrent plus : la rangée passe en gris contrasté et se dit inactive (audit mobile, n° 42).
    // Pas d'opacité, qui faisait tomber le texte sous le contraste lisible (relecture de la PR #357). Elles restent cliquables : l'onglet
    // choisi servira quand la recherche sera effacée.
    const rangee = filtres && filtres.noeud.querySelector(".puces");
    if (rangee) {
      if (q) rangee.setAttribute("aria-disabled", "true");
      else rangee.removeAttribute("aria-disabled");
    }
    corps.append(...(q && filtre.onglet !== "tous" ? [h("p", { class: "aide", role: "status" }, tr("La recherche porte sur tous les dossiers, quel que soit l'onglet."))] : []));
    if (!lignes.length) {
      corps.append(
        etat.db.dossiers.length
          ? q
            ? vide(tr("Aucun dossier ne correspond à « {recherche} »", { recherche: filtre.q.trim() }), tr("Vérifiez l'orthographe ou effacez la recherche."))
            : vide(tr("Aucun dossier ne correspond"), tr("Essayez un autre onglet ou effacez la recherche."))
          : vide(tr("Aucun dossier pour l'instant"), taxi ? tr("Un dossier regroupe le client, la course et sa Booking confirmation.") : excursions ? tr("Un dossier regroupe le client, ses services, la facture et les paiements.") : tr("Un dossier regroupe le client, le voyage, le devis, la facture et les paiements."), peut("dossiers.ecrire") ? h("a", { class: "bouton principal", href: "#/dossiers/nouveau" }, tr("Créer le premier dossier")) : null)
      );
      majPanneau();
      return;
    }
    // Revenir de la fiche : la page affichée doit contenir le dossier gardé (sinon la ligne n'existerait pas pour reprendre sa place).
    if (filtre.sel) { const rang = lignes.findIndex((r) => r.dossier.id === filtre.sel); if (rang >= limite) limite = Math.ceil((rang + 1) / PAGE) * PAGE; }
    const cocher = (r) => h("label", { class: "case-zone" }, h("input", { type: "checkbox", "aria-label": tr("Sélectionner {nomClient}", { nomClient: nomClient(r.client) }), checked: selection.has(r.dossier.id), onchange: (e) => { if (e.target.checked) selection.add(r.dossier.id); else selection.delete(r.dossier.id); majBarre(); } }));
    corps.append(
      cartes(lignes.slice(0, limite), (r) => [
        groupee ? cocher(r) : null,
        h(
          "a",
          { class: "carte-lien", href: `#/dossier/${r.dossier.id}` },
          h("span", { class: "carte-titre" }, nomClient(r.client)),
          h("span", { class: "carte-droite" }, r.total ? h("strong", null, formatMontant(r.total, r.devise)) : null, r.total && r.reste > 0 && r.statut !== "annule" ? h("span", null, tr("reste {montant}", { montant: formatMontant(r.reste, r.devise) })) : null),
          h("span", { class: "carte-sous" }, sousTitreDossier(r.dossier)),
          h("span", { class: "carte-pied" }, pastille(r.statut), r.dossier.date_depart ? h("span", { class: "ref" }, tr("Départ {date}", { date: formatDate(r.dossier.date_depart) })) : null)
        ),
      ]),
      h(
        "table",
        { class: "tableau tableau-dossiers seulement-bureau" },
        h("thead", null, h("tr", null, groupee ? h("th", { class: "case-cellule", scope: "col" }, h("label", { class: "case-zone" }, h("input", { type: "checkbox", "aria-label": tr("Sélectionner les dossiers affichés"), checked: lignes.slice(0, limite).every((r) => selection.has(r.dossier.id)), onchange: (e) => { lignes.slice(0, limite).forEach((r) => (e.target.checked ? selection.add(r.dossier.id) : selection.delete(r.dossier.id))); majBarre(); dessiner(); } }))) : null, [tr("Client"), tr("Intitulé"), tr("Départ"), tr("Statut"), tr("Total"), tr("Reste")].map((t, i) => h("th", { scope: "col", class: i >= 4 ? "num" : i === 1 ? "col-intitule" : i === 2 ? "col-depart" : null }, t)))),
        h(
          "tbody",
          null,
          lignes.slice(0, limite).map((r) =>
            h(
              "tr",
              { "data-dossier": r.dossier.id, tabindex: "0", class: "ligne-dossier", onclick: surLigne(r.dossier.id), onkeydown: surLigne(r.dossier.id), ondblclick: () => bureau.matches && naviguer(`#/dossier/${r.dossier.id}`) },
              groupee ? h("td", { class: "case-cellule" }, cocher(r)) : null,
              h("td", { "data-label": tr("Client") }, h("a", { href: `#/dossier/${r.dossier.id}` }, nomClient(r.client)), h("span", { class: "ref ref-sous" }, r.dossier.ref)),
              h("td", { "data-label": tr("Intitulé"), class: "col-intitule" }, voyageTexte(r.dossier.bandeau, r.dossier.pays)),
              h("td", { "data-label": tr("Départ"), class: "col-depart" }, r.dossier.date_depart ? formatDate(r.dossier.date_depart) : "-"),
              h("td", { "data-label": tr("Statut") }, pastille(r.statut)),
              h("td", { "data-label": tr("Total"), class: "num" }, r.total ? formatMontant(r.total, r.devise) : "-"),
              h("td", { "data-label": tr("Reste"), class: "num" }, r.total ? formatMontant(r.reste, r.devise) : "-")
            )
          )
        )
      ),
      piedDeListe(lignes)
    );
    if (lignes.length > limite) corps.append(h("p", { class: "plus" }, h("button", { class: "secondaire", type: "button", onclick: () => ((limite += PAGE), dessiner()) }, tr("Afficher plus ({x} restants)", { x: lignes.length - limite }))));
    else if (lignes.length > PAGE) corps.append(h("p", { class: "aide plus" }, tr("{n} dossiers affichés.", { n: lignes.length })));
    majPanneau();
  }

  // L'adresse suit l'onglet et le tri, marqués de l'entreprise : un rechargement ou un favori retrouve la même liste.
  const majUrl = () => history.replaceState(null, "", adresseListe(filtre, etat.entiteId));
  // Recherche collante, onglets en puces défilantes, tri dans la feuille « Filtrer » (à plat sur ordinateur).
  const filtres = barreFiltres({
    recherche: { valeur: filtre.q, placeholder: taxi ? tr("Client, réf., trajet, téléphone ou hôtel") : excursions ? tr("Client, réf., service, téléphone ou hôtel") : tr("Client, référence ou téléphone"),libelle: tr("Rechercher") },
    puces: { options: ongletsActifs().map(([cle, libelle]) => ({ valeur: cle, libelle: tr(libelle) })), valeur: filtre.onglet, libelle: tr("Dossiers") },
    filtres: [{ cle: "tri", libelle: tr("Trier par"), type: "select", neutre: "recents", valeur: filtre.tri, options: TRIS.map(([k, l]) => ({ valeur: k, libelle: tr(l) })) }],
    onchange: (v) => {
      filtre.onglet = v.puces;
      filtre.q = v.recherche;
      filtre.tri = v.tri;
      majUrl();
      limite = PAGE;
      dessiner();
    },
  });
  dessiner();
  majBarre();
  // De retour de la fiche, la ligne gardée reprend sa place à l'écran.
  if (filtre.sel) requestAnimationFrame(() => { const ligne = ligneDe(filtre.sel); if (ligne) ligne.scrollIntoView({ block: "nearest" }); });
  return h(
    "div",
    { "data-titre": tr("Dossiers") },
    h("div", { class: "entete" }, h("h1", null, tr("Dossiers")), peut("dossiers.ecrire") ? h("div", { class: "entete-actions" }, boutonAssistant(), h("a", { class: "bouton principal seulement-bureau", href: "#/dossiers/nouveau" }, tr("Nouveau dossier"))) : null),
    filtres.noeud,
    barre,
    zone
  );
}

// « Autre » de la liste des destinations : une clé, jamais le mot affiché (V-05 : en anglais, la valeur « Other » n'ouvrait pas le champ
// libre et le devis s'intitulait « OTHER »).
const AUTRE_DESTINATION = "__autre__";

export function nouveauDossier() {
  if (!peut("dossiers.ecrire")) return vide(tr("Accès réservé"), tr("Votre rôle ne permet pas de créer un dossier."), h("a", { class: "bouton secondaire", href: "#/dossiers" }, tr("Retour aux dossiers")));
  if (modeExcursions()) return nouveauDossierExcursions();
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const regl = reglages();
  const libellePays = tr(regl.dossier.libelle_pays || "Pays");
  // « ou créer » seulement pour qui peut créer un client : sinon le libellé promet une action absente (relecture de la PR #357).
  const avecNouveau = peut("clients.ecrire");
  const selClient = selecteurClient({ libelle: avecNouveau ? tr("Rechercher ou créer un client") : tr("Rechercher un client"), valeur: params.get("client") || "", avecNouveau, surChangement: () => majClient() });
  const nvCivilite = h("select", { id: "civ" }, regl.listes.civilites.map((c) => h("option", { value: c }, tr(c))));
  const nvPrenom = h("input", { id: "prenom", autocomplete: "off", oninput: majRef });
  const nvNom = h("input", { id: "nom", autocomplete: "off", oninput: majRef });
  const nvAdresse = h("textarea", { id: "adr", rows: 3, placeholder: tr("Rue et numéro\nCode postal, ville, pays") });
  const nvTel = h("input", { id: "tel", type: "tel", inputmode: "tel", autocomplete: "off", placeholder: "+41 79 123 45 67" });
  const nvEmail = h("input", { id: "email", type: "email", inputmode: "email", autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
  const blocNouveau = h("div", { class: "grille-form" }, champ(tr("Civilité"), nvCivilite), champ(tr("Prénom"), nvPrenom), champ(tr("Nom"), nvNom), champ(tr("Téléphone"), nvTel), champ("E-mail", nvEmail), champ(tr("Adresse"), nvAdresse));

  const pays = h("select", { id: "pays", onchange: majBandeau }, regl.listes.pays.map((p) => h("option", { value: p }, p)), h("option", { value: AUTRE_DESTINATION }, tr("Autre")));
  const paysLibre = h("input", { id: "pays-libre", oninput: majBandeau });
  const champPaysLibre = champ(tr("{libellePays} (autre)", { libellePays }), paysLibre);
  const typeDoc = h("select", { id: "type-doc" }, h("option", { value: "devis" }, tr("Un devis")), h("option", { value: "facture" }, tr("Directement une facture")));
  const depart = h("input", { id: "depart", type: "date", onchange: majBandeau });
  const retour = h("input", { id: "retour", type: "date", onchange: majBandeau });
  const bandeau = h("input", { id: "bandeau" });
  const ref = h("input", { id: "ref" });
  let bandeauManuel = false;
  let refManuelle = false;
  bandeau.addEventListener("input", () => (bandeauManuel = true));
  ref.addEventListener("input", () => (refManuelle = true));

  const paysChoisi = () => (pays.value === AUTRE_DESTINATION ? paysLibre.value.trim() : pays.value);

  function majClient() {
    blocNouveau.hidden = !selClient.nouveau;
    // Le nom tapé dans la recherche est repris (prénom et nom séparés), sans écraser ce qui a déjà été écrit dans ces champs.
    if (selClient.nouveau && !nvPrenom.value && !nvNom.value) {
      const id = identiteDepuisSaisie(selClient.texteSaisi);
      nvPrenom.value = id.prenom;
      nvNom.value = id.nom;
    }
    majRef();
  }
  function majBandeau() {
    champPaysLibre.hidden = pays.value !== AUTRE_DESTINATION;
    if (!bandeauManuel) {
      const periode = periodeTexte(depart.value, retour.value, langueDocuments(regl));
      // Un modèle sans pays ou sans période ne garde pas de séparateur orphelin.
      bandeau.value = regl.dossier.modele_bandeau.replace("{PAYS}", paysChoisi().toUpperCase()).replace("{PERIODE}", periode).replace(/^[\s-]+|[\s-]+$/g, "");
    }
    majRef();
  }
  function majRef() {
    if (refManuelle) return;
    const c = selClient.valeur ? clientParId(selClient.valeur) : selClient.nouveau ? { prenom: nvPrenom.value, nom: nvNom.value } : null;
    const pret = c && (c.prenom || c.nom) && (regl.numerotation.mode === "sequence" || paysChoisi());
    ref.value = pret ? nouvelleRef({ numerotation: regl.numerotation, prenom: c.prenom, nom: c.nom, dateIso: aujourdhui(), pays: paysChoisi(), refsExistantes: etat.db.dossiers.map((d) => d.ref) }) : "";
  }

  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Créer le dossier"));

  async function creer(e) {
    e.preventDefault();
    erreur.textContent = "";
    if (!selClient.valeur && !selClient.nouveau) {
      erreur.textContent = tr("Choisissez un client dans la recherche, ou créez-en un.");
      document.getElementById("client").focus();
      return;
    }
    let coordonnees = { telephone: "", email: "" };
    if (selClient.nouveau) {
      // Le téléphone garde la règle des fiches client : indicatif obligatoire (+41, +33, +66…), jamais deviné.
      erreurChamp(nvTel, "");
      const verif = verifierNouveauClient({ nom: nvNom.value, telephone: nvTel.value, email: nvEmail.value });
      if (!verif.ok) {
        if (verif.champ === "nom") (erreur.textContent = tr("Indiquez le nom du client.")), nvNom.focus();
        else if (verif.champ === "telephone") (erreurChamp(nvTel, messageTelephone(verif.raison, verif.proposition)), nvTel.focus());
        else (erreur.textContent = tr("Cette adresse e-mail est illisible : vérifiez-la."), nvEmail.focus());
        return;
      }
      coordonnees = verif.valeurs;
    }
    if (!ref.value.trim()) {
      erreur.textContent = regl.numerotation.mode === "sequence" ? tr("Indiquez la référence.") : tr("Indiquez la référence et le champ « {champ} ».", { champ: libellePays });
      return;
    }
    if (etat.db.dossiers.some((d) => d.ref === ref.value.trim())) {
      erreur.textContent = tr("Cette référence existe déjà. Modifiez-la.");
      ref.focus();
      return;
    }
    bouton.disabled = true;
    bouton.textContent = tr("Création…");
    try {
      // Référence en séquence non modifiée à la main : le numéro définitif vient de la base, qui ne le redonne jamais.
      if (!refManuelle && regl.numerotation.mode === "sequence") {
        const s = sequenceRef({ numerotation: regl.numerotation, dateIso: aujourdhui(), refsExistantes: etat.db.dossiers.map((x) => x.ref) });
        ref.value = refDepuisNumero(regl.numerotation, s.debut, await numeroSuivant(s.annee, s.dernier));
      }
      let clientId = selClient.valeur;
      if (!clientId) {
        const c = await inserer("clients", { civilite: nvCivilite.value, prenom: nvPrenom.value.trim(), nom: nvNom.value.trim(), adresse: nvAdresse.value.trim(), telephone: coordonnees.telephone, email: coordonnees.email, notes: "" });
        clientId = c.id;
      }
      const d = await inserer("dossiers", {
        ref: ref.value.trim(),
        client_id: clientId,
        pays: paysChoisi(),
        bandeau: bandeau.value.trim(),
        date_depart: depart.value || null,
        date_retour: retour.value || null,
        accepte_le: typeDoc.value === "facture" ? aujourdhui() : null,
        annule: false,
        notes: "",
      });
      const doc = await inserer("documents", {
        dossier_id: d.id,
        type: typeDoc.value,
        date_emission: aujourdhui(),
        envoye_le: null,
        updated_at: new Date().toISOString(),
        contenu: { ...CONTENU_DEFAUT(), bandeau: bandeau.value.trim(), variante: (regl.textes.variantes[0] || {}).id || "", equivalents: { actif: false, ...(thaiPresent() ? { eur: regl.taux.eur, thb: regl.taux.thb } : { lignes: regl.listes.devises.filter((x) => x && x !== regl.devise).map((x) => ({ code: x, taux: regl.taux[x.toLowerCase()] ?? null })) }) } },
      });
      naviguer(`#/doc/${doc.id}`);
    } catch (err) {
      erreur.textContent = /duplicate|unique|23505/i.test(err.message) ? tr("Cette référence existe déjà. Modifiez-la.") : err.message;
      bouton.disabled = false;
      bouton.textContent = tr("Créer le dossier");
    }
  }

  majClient();
  majBandeau();

  return h(
    "div",
    { "data-titre": tr("Nouveau dossier") },
    h("div", { class: "entete" }, h("h1", null, tr("Nouveau dossier"))),
    h(
      "form",
      { class: "formulaire", onsubmit: creer },
      h("fieldset", null, h("legend", null, tr("Client")), selClient.noeud, blocNouveau),
      h(
        "fieldset",
        null,
        h("legend", null, tr("Dossier")),
        h("div", { class: "grille-form" }, champ(libellePays, pays), champPaysLibre, champ(tr("Début"), depart, tr("Facultatif : sans date, le dossier reste « Dates à fixer ».")), champ(tr("Fin"), retour)),
        champ(tr("Titre affiché sur le document"), bandeau, tr("Se remplit avec le modèle de l'entreprise, le pays et les dates. Modifiable à la main.")),
        champ(tr("Référence"), ref, regl.numerotation.mode === "sequence" ? tr("Numéro suivant de l'année pour cette entreprise.") : tr("Initiales, date du jour et pays.")),
        champ(tr("Premier document"), typeDoc)
      ),
      erreur,
      h("div", { class: "actions" }, h("a", { class: "bouton secondaire", href: "#/dossiers" }, tr("Annuler")), bouton)
    )
  );
}
