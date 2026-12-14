import { etat, resumes, inserer, modifier, nomClient, naviguer, reglages, peut, equipe, modeExcursions, modeTaxi, numeroSuivant, moduleActif, clientParId, thaiPresent, voitToutDans } from "../etat.mjs";
import { nouveauDossierExcursions } from "./nouveau-excursions.mjs";
import { h, champ, vider, toast, erreurChamp, icone, ajouter } from "../ui.mjs";
import { identiteDepuisSaisie, verifierNouveauClient, messageTelephone, numerosClient } from "../client-calc.mjs";
import { formatMontant, formatDate, aujourdhui, nouvelleRef, sequenceRef, refDepuisNumero, periodeTexte, aFaire, acompteDu, commissionNulle } from "../calc.mjs";
import { CONTENU_DEFAUT } from "../defauts.mjs";
import { langueDocuments } from "../documents-reglages-calc.mjs";
import { vide, voyageTexte } from "./commun.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { appliquerFormulaire } from "./ecrans-formulaires.mjs";
import { colonnesDe, colonnesChoisies, triDeDepart, comparerValeurs } from "../ecrans-listes-calc.mjs";
import { contexteListes, cleListe, barreVues, quandChampsPrets, texteCourt } from "./ecrans-listes.mjs";
import { vouchersDuDossier } from "./voucher.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { filtreDeLEntite, filtreDepuisAdresse, adresseListe } from "../filtre-entite-calc.mjs";
import { poserOrigine } from "../fiche-origine.mjs";
import { brouillonEcran } from "../brouillon-ecran.mjs";
import { noteBrouillon } from "./brouillon-note.mjs";
import { aTraiter } from "../demarrage-calc.mjs";
import { actionSuivante, piecesDossier } from "../dossier-resume-calc.mjs";
import { commissionsADemander, joursCommission } from "../taxi-calc.mjs";
import { infosLigne, etatArgent, compareParDate, trancheDate, sommesListe, aRendre } from "../dossiers-liste-calc.mjs";
import { teteSection, champCherche, choixListe, filtresBoutons, thTri, statutJauge, jauge, jourRelatif, demainDe } from "./listes-commun.mjs";
import { nomStatutDossier, statutRenomme } from "../ecrans-calc.mjs";

// Liste des dossiers, dessinée comme la maquette D (refonte fidèle, 07.12.2026) : titre moyen, onglets « Dossiers / Par date / Demandes »,
// recherche « Client, réf., téléphone, hôtel », filtre et tri en sélecteurs au téléphone (boutons et en-têtes de colonne au bureau), ligne
// des totaux, puis une ligne dense par dossier (client en gras, état d'argent à droite avec sa jauge, service, date et heure, total).
// Au bureau, le tableau et le panneau de détail à droite (dossiers-panneau.mjs). Les demandes du site sont un onglet de Dossiers.

const ferme = (r) => r.statut === "annule" || r.statut === "sans_suite";
// Un dossier dont le client a dit oui (accepté, acompte reçu) : seul son reste est dû. Un devis ou un brouillon n'est pas « à encaisser ».
const accepte = (r) => r.statut === "accepte" || r.statut === "acompte";
const enCours = (r) => ["brouillon", "devis_envoye", "accepte", "acompte"].includes(r.statut);
const finCourse = (r) => r.dossier.date_retour || r.dossier.date_depart || null;

// Les filtres de chaque entreprise : [clé, libellé, garde(r, x)] ; `x` : { i: infos de ligne, retard, ajd }. Les clés d'avant restent
// (« cours », « encaisser », « attente », « soldes »…) : les liens des autres écrans (#/dossiers?onglet=encaisser) ouvrent le même filtre.
const F = {
  tous: ["tous", N_("Tous"), () => true],
  encaisser: ["encaisser", N_("À encaisser"), (r) => accepte(r) && r.reste > 0],
  partiel: ["partiel", N_("Payé en partie"), (r) => accepte(r) && r.recu > 0 && r.reste > 0],
  soldes: ["soldes", N_("Soldés"), (r) => r.statut === "solde" || r.statut === "sur_place"],
  annules: ["annules", N_("Annulés"), (r) => r.statut === "annule"],
  cours: ["cours", N_("En cours"), enCours],
  rien: ["rien", N_("Rien reçu"), (r) => accepte(r) && !(r.recu > 0) && r.reste > 0],
  surplace: ["surplace", N_("Paiement sur place"), (r) => !ferme(r) && r.surPlace > 0],
  sansdate: ["sansdate", N_("Date à fixer"), (r, x) => !ferme(r) && !x.i.date],
  rembourser: ["rembourser", N_("À rembourser"), (r) => aRendre(r.dossier) > 0],
  retard: ["retard", N_("En retard"), (r, x) => x.retard],
  attente: ["attente", N_("Devis en attente"), (r) => r.statut === "devis_envoye"],
  sans_suite: ["sans_suite", N_("Sans suite"), (r) => r.statut === "sans_suite"],
};
// Taxi : tout est payé au chauffeur ; les courses se rangent par date.
const FT = {
  tous: ["tous", N_("Toutes"), () => true],
  cours: ["cours", N_("À venir"), (r, x) => r.statut !== "annule" && (!finCourse(r) || finCourse(r) >= x.ajd)],
  passees: ["passees", N_("Passées"), (r, x) => r.statut !== "annule" && !!finCourse(r) && finCourse(r) < x.ajd],
  annules: ["annules", N_("Annulées"), (r) => r.statut === "annule"],
};
function filtresDe() {
  if (modeTaxi()) return { principaux: [FT.tous, FT.cours, FT.passees, FT.annules], autres: [] };
  if (modeExcursions()) return { principaux: [F.tous, F.encaisser, F.partiel, F.soldes, F.annules], autres: [F.cours, F.rien, F.surplace, F.sansdate, F.rembourser] };
  return { principaux: [F.tous, F.encaisser, F.partiel, F.retard, F.attente, F.soldes], autres: [F.cours, F.rembourser, F.annules, F.sans_suite] };
}
// Un filtre qui porte le nom d'un statut prend le nom que l'agence lui a donné.
const STATUT_DU_FILTRE = { soldes: "solde", annules: "annule", sans_suite: "sans_suite" };
const nomFiltre = (x) => statutRenomme("dossier", STATUT_DU_FILTRE[x[0]]) || tr(x[1]);
const tousFiltres = () => { const f = filtresDe(); return [...f.principaux, ...f.autres]; };

// Tris : la date (aujourd'hui, à venir, à fixer, puis le passé), le nom, le reste à payer (le prix en taxi), le plus récent.
const TRIS = { date: N_("Par date"), depart: N_("Par date"), client: N_("Par nom"), reste: N_("Par reste à payer"), total: N_("Par prix"), recents: N_("Plus récents") };
// En Agence, la date est celle du départ du voyage.
const trisDe = () => (modeTaxi() ? ["date", "client", "total", "recents"] : modeExcursions() ? ["date", "client", "reste", "recents"] : ["depart", "client", "reste", "recents"]);
const resteTri = (x) => Math.max(0, x.r.reste || 0) + aRendre(x.r.dossier);
const totalTri = (x) => x.r.total || x.r.surPlace || x.i.prix || 0;
const COMPARE = {
  date: (a, b, ajd) => compareParDate(a.i, b.i, ajd),
  depart: (a, b, ajd) => compareParDate(a.i, b.i, ajd),
  client: (a, b) => nomClient(a.r.client).localeCompare(nomClient(b.r.client)),
  reste: (a, b) => resteTri(b) - resteTri(a),
  total: (a, b) => totalTri(b) - totalTri(a),
  recents: (a, b) => (a.r.dossier.created_at < b.r.dossier.created_at ? 1 : -1),
};

// Valeurs enregistrées en français dans les réglages (civilités, nom du champ « pays ») : on traduit seulement l'affichage.
const _AFFICHAGE = [N_("Madame"), N_("Monsieur"), N_("Mademoiselle"), N_("Pays"), N_("Service"), N_("Trajet")];

// Un filtre par entreprise : la recherche et le filtre d'Agence ne suivent pas dans Excursions (audit mobile du 26.11.2026).
// `sel` : le dossier ouvert dans le panneau de détail du bureau, gardé pour le retour depuis la fiche (D13).
const FILTRE_DEFAUT = { onglet: "tous", q: "", tri: "date", sens: 1, sel: "" };
// Le panneau de détail ne s'ouvre que là où la place le permet : liste et panneau côte à côte (D13).
const LARGEUR_PANNEAU = "(min-width: 1240px)";
// Téléphone : même requête que la coque (moins de 900 px, ou téléphone tenu en paysage).
const TELEPHONE = "not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)";
let recherche = null;
const RECHERCHE_SIMPLE = { lignesTrouvees: (resumes, q, { nomClient: nom }) => resumes.filter((r) => `${nom(r.client)} ${r.dossier.ref}`.toLowerCase().includes(q.trim().toLowerCase())) };
let bureau_ = null;
let telephone_ = null;
let redessiner = null;
const memoFiltres = new Map();
let filtre = FILTRE_DEFAUT;
const PAGE = 50;
// Dossiers cochés pour une action groupée (changer de responsable), et le mode « Choisir plusieurs » qui montre les cases.
const selection = new Set();
let choixMultiple = false;

// « lun. 7 » (le mois s'ajoute s'il n'est pas celui d'aujourd'hui) : la colonne « Prochaine étape » est étroite.
const jourVoucher = (iso, ajd) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeActive(), { weekday: "short", day: "numeric", timeZone: "UTC", ...(iso.slice(0, 7) !== ajd.slice(0, 7) ? { month: "short" } : {}) });
// « EX-2026-0034 » ne se répète pas sur chaque ligne : le numéro suffit (la recherche et l'infobulle gardent la référence entière).
const refCourte = (ref) => String(ref || "").replace(/^[A-Z]{1,4}-\d{4}-/, "");
// Un montant sans sa devise, pour les colonnes dont l'en-tête la dit (« Total THB »).
const chiffre = (n, devise) => formatMontant(n, devise).replace(devise || "", "").replace(/^[\s ]+|[\s ]+$/g, "");
const LIBELLE_TRANCHE = { today: N_("Aujourd'hui"), tomorrow: N_("Demain"), later: N_("Plus tard"), undated: N_("Date à fixer"), past: N_("Passés") };

// Le mot d'argent d'une ligne (à droite du nom), avec sa jauge. Sans le droit de voir les chiffres : le mot seul.
function motArgent(x, voir) {
  const a = x.a;
  const m = (n) => (voir && n ? h("b", null, formatMontant(n, x.r.devise)) : null);
  let mot;
  if (a.mot === "prix") mot = voir ? formatMontant(a.montant, x.r.devise) : "";
  else if (a.mot === "annulee") mot = statutRenomme("dossier", "annule") || tr("Annulée");
  else if (a.mot === "rendre") mot = tr("À rembourser");
  else if (a.mot === "solde") mot = statutRenomme("dossier", "solde") || tr("Soldé");
  else if (a.mot === "retard") mot = tr("En retard");
  else if (a.mot === "reste") mot = tr("Reste");
  else mot = nomStatutDossier(x.r.statut);
  if (!mot) return null;
  return h("span", { class: `lst-am ${a.cl}` }, a.code ? jauge(a.code) : null, h("span", null, mot, a.montant && a.mot !== "prix" && voir ? " " : null, a.mot !== "prix" ? m(a.montant) : null));
}

// Le statut du tableau (colonne « Statut ») : la jauge et un mot court, le même vocabulaire que la maquette.
function statutCourt(x) {
  const r = x.r;
  if (modeTaxi()) return r.statut === "annule" ? statutJauge("annule", statutRenomme("dossier", "annule") || tr("Annulée"), "alerte") : finCourse(r) && finCourse(r) < x.ajd ? statutJauge("solde", tr("Course passée"), "doux") : statutJauge("attente", tr("À venir"), "ok");
  if (r.statut === "annule") return statutJauge("annule", nomStatutDossier("annule"), "alerte");
  if (r.statut === "sans_suite") return statutJauge("sans_suite", nomStatutDossier("sans_suite"), "doux");
  if (!modeExcursions()) return statutJauge(x.a.code || "attente", nomStatutDossier(r.statut), x.a.cl === "ok" ? "ok" : x.a.cl === "doux" ? "doux" : "du");
  if (r.statut === "sur_place") return statutJauge("sur_place", nomStatutDossier("sur_place"), "ok");
  if (!r.total) return statutJauge("attente", nomStatutDossier(r.statut), "doux");
  if (r.reste <= 0) return statutJauge("solde", statutRenomme("dossier", "solde") || tr("Soldé"), "ok");
  return r.recu > 0 ? statutJauge("partiel", tr("Payé en partie"), "du") : statutJauge("attente", tr("À payer"), "du");
}

// La prochaine étape, en lien vers la fiche qui la fait (même règle que la fiche : actionSuivante). Le voucher modifié depuis son envoi
// et la facture à renvoyer ne se lisent que dans la fiche (il y faut l'état d'envoi de chaque document).
function prochaineEtape(x, services, droit) {
  const r = x.r;
  const d = r.dossier;
  // La liste n'a pas les documents : devis et facture viennent du résumé tenu par la base. Sans le droit de voir les montants, la fiche n'a pas
  // de documents non plus : rien n'en est dit ici.
  const p = droit.finances ? piecesDossier(r) : { avecDevis: false, devisEnvoye: false, facture: false, aEnvoyer: null };
  const aEnvoyer = droit.docs && !modeTaxi() ? p.aEnvoyer : null;
  const excursions = modeExcursions();
  const taxi = modeTaxi();
  // De l'argent à rendre passe avant tout (la fiche le propose dans son paiement).
  if (aRendre(d) > 0 && droit.paiements && droit.finances && !taxi) return h("a", { class: "lst-etape", "data-etape": "rembourser", href: `#/dossier/${d.id}?paiement=rembourser` }, tr("Rembourser"));
  // Acompte reçu : même règle que la fiche (le montant de l'acompte, sinon le premier paiement).
  const acompte = acompteDu(r.total, r.pct ?? reglages().conditions.acompte_pct);
  // Les services qui ont un voucher (comme la fiche). « Modifié depuis l'envoi » ne se juge pas d'ici : il faut les documents du dossier, que la
  // liste ne charge pas.
  const s = actionSuivante({ annule: !!d.annule, statut: r.statut, aEnvoyer, avecDevis: p.avecDevis, devisEnvoye: p.devisEnvoye, accepte: !!d.accepte_le, facture: p.facture, acompteRecu: acompte > 0 ? r.recu >= acompte : r.recu > 0, reservations: services, vouchers: excursions ? vouchersDuDossier(d.id).map(({ reservation }) => ({ reservation })) : [], reste: r.reste, excursions, taxi, droit, aujourdhui: x.ajd });
  if (!s) return null;
  const lien = (libelle, suite = "") => h("a", { class: "lst-etape", "data-etape": s.cle, href: `#/dossier/${d.id}${suite}` }, libelle);
  if (s.cle === "voucher") return lien(s.voucher.reservation.date_service ? tr("Voucher {jour}", { jour: jourVoucher(s.voucher.reservation.date_service, x.ajd) }) : tr("Voucher"));
  if (s.cle === "envoyer") return lien(s.type === "devis" ? tr("Envoyer le devis") : tr("Envoyer la facture"));
  if (s.cle === "renvoyer") return lien(tr("Renvoyer la facture"));
  if (s.cle === "accepter") return lien(tr("Le client a accepté"));
  if (s.cle === "facture") return lien(tr("Créer la facture"));
  if (s.cle === "paiement") return lien(tr("Encaisser"), "?paiement=1");
  return null;
}

export function listeDossiers() {
  selection.clear();
  choixMultiple = false;
  // Le tri de départ et les colonnes choisis dans « Personnaliser » (ou par la vue choisie).
  const triChoisi = () => {
    const t = triDeDepart(cleListe(), "dossiers", contexteListes());
    return t ? { tri: t.cle, sens: t.sens } : { tri: FILTRE_DEFAUT.tri, sens: 1 };
  };
  filtre = filtreDeLEntite(memoFiltres, etat.entiteId, { ...FILTRE_DEFAUT, ...triChoisi() });
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const taxi = modeTaxi();
  const excursions = modeExcursions();
  const agence = !taxi && !excursions;
  // Même règle que l'écran des demandes (siteVisible de la coque) : qui voit toute l'entreprise (relecture du 07.12.2026).
  const avecDemandes = moduleActif("demandes_site") && peut("dossiers.lire") && voitToutDans(etat.entiteId);
  const vues = ["liste", ...(agence ? [] : ["date"]), ...(avecDemandes ? ["demandes"] : [])];
  const vue = vues.includes(params.get("vue")) ? params.get("vue") : "liste";
  // Un filtre d'une autre entreprise (« Payé en partie » de Secret) n'existe pas forcément ici : on revient à « Tous ».
  const cles = tousFiltres().map(([k]) => k);
  const triConnu = [...Object.keys(COMPARE), ...colonnesDe("dossiers", contexteListes()).filter((c) => c.extra).map((c) => c.cle)];
  Object.assign(filtre, filtreDepuisAdresse(params, etat.entiteId, { onglets: cles, tris: triConnu }));
  if (!cles.includes(filtre.onglet)) filtre.onglet = "tous";
  // Un tri sur un champ de l'agence reste, même avant que les champs soient lus.
  if (!triConnu.includes(filtre.tri) && !/^c[cd]:/.test(filtre.tri)) filtre.tri = "date";
  // « Par date » et « Départ le plus proche » sont le même ordre : chaque entreprise garde son mot.
  if (filtre.tri === "date" && agence) filtre.tri = "depart";
  if (filtre.tri === "depart" && !agence) filtre.tri = "date";
  const titre = taxi ? tr("Courses") : tr("Dossiers");
  const nomOrigine = taxi ? N_("Courses") : N_("Dossiers");
  const nbDemandes = avecDemandes ? aTraiter(etat.db.demandes_site || []).length : 0;
  const onglets = vues.length > 1
    ? vues.map((v) => ({ libelle: v === "liste" ? (taxi ? tr("Liste") : tr("Dossiers")) : v === "date" ? tr("Par date") : tr("Demandes"), href: v === "liste" ? "#/dossiers" : `#/dossiers?vue=${v}`, actif: v === vue, n: v === "demandes" ? nbDemandes : v === "liste" && !telephone().matches ? etat.db.dossiers.length : 0 }))
    : [];
  if (!bureau_) (bureau_ = window.matchMedia(LARGEUR_PANNEAU)).addEventListener("change", () => redessiner && redessiner());
  if (!telephone_) (telephone_ = window.matchMedia(TELEPHONE)).addEventListener("change", () => redessiner && redessiner());
  const bureau = bureau_;
  const mobile = () => telephone_.matches;
  const voir = peut("finances.voir");
  const corps = h("div", { class: "lst-corps" });
  const zonePanneau = h("div", { class: "dossiers-panneau" });
  // La zone porte toute la colonne de la liste (en-tête, outils, tableau) et le panneau : ouvert, il prend la hauteur de l'écran, collé à droite (maquette D).
  const colonne = h("div", { class: "lst-colonne" });
  const zone = h("div", { class: "lst-zone dossiers-zone" }, colonne, zonePanneau);
  const outilsTel = h("div", { class: "lst-outils" });
  const filtresBureau = h("div", { class: "lst-filtres-zone" });
  const barre = h("div", { class: "barre-selection", hidden: true });
  const racine = h("div", { class: "lst lst-dossiers", "data-titre": titre, "data-large": "1" });

  // ---- Recherche : le même texte au téléphone et au bureau, gardé par entreprise ----
  const placeholder = agence ? tr("Client, réf., téléphone") : tr("Client, réf., téléphone, hôtel");
  const surSaisie = (v) => {
    filtre.q = v;
    limite = PAGE;
    dessiner();
  };
  // Le libellé lu par le lecteur d'écran dit tout ce que la recherche trouve, entreprise par entreprise.
  const libelleCherche = taxi ? tr("Client, réf., trajet, téléphone ou hôtel") : excursions ? tr("Client, réf., service, téléphone ou hôtel") : tr("Client, référence ou téléphone");
  // Fenêtre étroite (tablette) : le champ se resserre, un mot suffit plutôt qu'une liste coupée.
  const chercheBureau = vue === "demandes" ? null : champCherche({ id: "filtre-recherche", valeur: filtre.q, placeholder: window.matchMedia("(max-width: 1100px)").matches ? tr("Rechercher") : placeholder, libelle: libelleCherche, surSaisie });
  const chercheTel = vue === "demandes" ? null : champCherche({ id: "filtre-recherche-tel", valeur: filtre.q, placeholder, libelle: libelleCherche, surSaisie });

  // ---- Sélection multiple (changer de responsable) : derrière « Choisir plusieurs », les cases n'encombrent pas la liste ----
  const groupee = peut("dossiers.ecrire") && vue === "liste";
  const majBarre = () => {
    barre.hidden = !choixMultiple;
    if (barre.hidden) return;
    const sel = h("select", { id: "attrib-resp", "aria-label": tr("Nouveau responsable") }, h("option", { value: "" }, tr("Choisir un responsable…")));
    equipe().then((gens) => gens.forEach((p) => sel.append(h("option", { value: p.user_id }, p.nom || p.email))));
    barre.replaceChildren(
      h("strong", null, selection.size ? pluriel(selection.size, N_("{n} dossier sélectionné"), N_("{n} dossiers sélectionnés")) : tr("Cochez les dossiers")),
      sel,
      h("button", { class: "principal petit", type: "button", disabled: !selection.size, onclick: async () => {
        if (!sel.value) return toast(tr("Choisissez d'abord un responsable."), true);
        let n = 0;
        for (const id of [...selection]) { try { await modifier("dossiers", id, { responsable_id: sel.value }); n++; } catch (err) { toast(tr("Un dossier n'a pas pu être modifié : {message}", { message: err.message }), true); } }
        selection.clear();
        toast(tr("Responsable changé pour {dossiers}.", { dossiers: pluriel(n, N_("dossier"), N_("dossiers")) }));
        majBarre();
        dessiner();
      } }, tr("Attribuer")),
      selection.size ? h("button", { class: "lien", type: "button", onclick: () => (selection.clear(), majBarre(), dessiner()) }, tr("Tout désélectionner")) : null,
      h("button", { class: "lien", type: "button", onclick: () => (selection.clear(), (choixMultiple = false), majBarre(), dessiner()) }, tr("Terminer"))
    );
  };
  const boutonPlusieurs = () => (groupee ? h("button", { type: "button", class: "lien lst-plusieurs", "aria-pressed": String(choixMultiple), onclick: () => ((choixMultiple = !choixMultiple), choixMultiple || selection.clear(), majBarre(), dessiner()) }, choixMultiple ? tr("Terminer la sélection") : tr("Choisir plusieurs")) : null);
  const cocher = (r) => h("label", { class: "case-zone" }, h("input", { type: "checkbox", "aria-label": tr("Sélectionner {nomClient}", { nomClient: nomClient(r.client) }), checked: selection.has(r.dossier.id), onchange: (e) => { if (e.target.checked) selection.add(r.dossier.id); else selection.delete(r.dossier.id); majBarre(); } }));

  let limite = PAGE;
  let pilote = null;
  const apresDessin = async (lignes) => {
    const m = await import("./dossiers-panneau.mjs");
    pilote ||= m.piloter({ zone, zonePanneau, filtre, bureau, limite: () => limite, rallonger: (v) => ((limite = v), dessiner()), page: PAGE });
    pilote.maj(lignes);
  };
  redessiner = () => racine.isConnected && dessiner();

  // L'adresse suit le filtre et le tri, marqués de l'entreprise : un rechargement ou un favori retrouve la même liste.
  const majUrl = () => history.replaceState(null, "", adresseListe(filtre, etat.entiteId));
  const choisirFiltre = (v) => {
    filtre.onglet = v;
    limite = PAGE;
    majUrl();
    dessiner();
  };
  const toutAfficher = () => {
    filtre.q = "";
    filtre.onglet = "tous";
    for (const c of racine.querySelectorAll("input[type=search]")) (c.value = ""), c.dispatchEvent(new Event("input"));
    majUrl();
    dessiner();
  };
  const choisirTri = (cle) => {
    filtre.sens = filtre.tri === cle ? -filtre.sens : 1;
    filtre.tri = cle;
    majUrl();
    dessiner();
  };

  // Les infos de chaque dossier, lues une fois par dessin.
  function lignesCalculees() {
    const ajd = aujourdhui();
    const parDossier = new Map();
    for (const s of etat.db.reservations || []) {
      if (!parDossier.has(s.dossier_id)) parDossier.set(s.dossier_id, []);
      parDossier.get(s.dossier_id).push(s);
    }
    const tous = resumes();
    const enRetard = agence ? new Set(aFaire(tous, ajd, reglages()).filter((y) => y.type === "acompte_retard" || y.type === "solde_du").map((y) => y.resume.dossier.id)) : new Set();
    return tous.map((r) => {
      const services = parDossier.get(r.dossier.id) || [];
      const i = infosLigne(r, services, ajd, { agence, intitule: voyageTexte(r.dossier.bandeau, r.dossier.pays) });
      const retard = enRetard.has(r.dossier.id);
      return { r, i, retard, ajd, services, a: etatArgent(r, { taxi, enRetard: retard }) };
    });
  }

  function dessiner() {
    // Le code de la recherche arrive au premier mot tapé : la liste affichée reste en place jusque-là.
    if (vue !== "demandes" && filtre.q.trim() && !recherche) {
      import("../dossiers-recherche-calc.mjs").then((m) => ((recherche = m), dessiner()), () => ((recherche = RECHERCHE_SIMPLE), dessiner()));
      return;
    }
    vider(corps);
    if (vue === "demandes") return dessinerDemandes();
    if (vue === "date") return dessinerParDate();
    const q = filtre.q.trim() !== "";
    const toutes = lignesCalculees();
    const garde = (tousFiltres().find(([k]) => k === filtre.onglet) || tousFiltres()[0])[2];
    // La recherche (D16) porte sur tous les dossiers, quel que soit le filtre : un dossier soldé ou annulé ne doit pas devenir introuvable.
    const trouves = q ? new Set(recherche.lignesTrouvees(toutes.map((x) => x.r), filtre.q, { reservations: etat.db.reservations, avecLieux: excursions || taxi, entiteId: etat.entiteId, nomClient }).map((r) => r.dossier.id)) : null;
    const ajd = aujourdhui();
    const lignes = toutes.filter((x) => (q ? trouves.has(x.r.dossier.id) : garde(x.r, x)));
    const cmp = COMPARE[filtre.tri] || COMPARE.date;
    const ajoutee = colonnesDe("dossiers", contexteListes()).find((c) => c.extra && c.cle === filtre.tri);
    lignes.sort(ajoutee ? (a, b) => comparerValeurs(ajoutee.valeur(a), ajoutee.valeur(b), filtre.sens) || COMPARE.recents(a, b) : (a, b) => filtre.sens * cmp(a, b, ajd) || COMPARE.recents(a, b));
    // La fiche ouverte depuis cette liste en tire « ‹ Dossiers » et ses flèches précédent / suivant, dans l'ordre de l'écran.
    poserOrigine({ libelle: nomOrigine, href: location.hash.startsWith("#/dossiers") ? location.hash : "#/dossiers", ids: lignes.map((x) => x.r.dossier.id) });
    dessinerOutils(toutes, lignes);
    if (!lignes.length) {
      corps.append(
        etat.db.dossiers.length
          ? h("div", { class: "lst-vide" }, h("p", null, h("strong", null, q ? tr("Aucun dossier ne correspond à « {recherche} »", { recherche: filtre.q.trim() }) : tr("Aucun dossier ne correspond"))), h("p", { class: "aide" }, q ? tr("Vérifiez l'orthographe ou effacez la recherche.") : tr("Essayez un autre onglet ou effacez la recherche.")), h("button", { class: "secondaire", type: "button", onclick: toutAfficher }, tr("Tout afficher")))
          : vide(tr("Aucun dossier pour l'instant"), taxi ? tr("Un dossier regroupe le client, la course et sa confirmation de réservation.") : excursions ? tr("Un dossier regroupe le client, ses services, la facture et les paiements.") : tr("Un dossier regroupe le client, le voyage, le devis, la facture et les paiements."), peut("dossiers.ecrire") ? h("a", { class: "bouton principal", href: "#/dossiers/nouveau" }, tr("Créer le premier dossier")) : null)
      );
      apresDessin([]);
      return;
    }
    // Revenir de la fiche : la page affichée doit contenir le dossier gardé (sinon la ligne n'existerait pas pour reprendre sa place).
    if (filtre.sel) { const rang = lignes.findIndex((x) => x.r.dossier.id === filtre.sel); if (rang >= limite) limite = Math.ceil((rang + 1) / PAGE) * PAGE; }
    const vus = lignes.slice(0, limite);
    const parJour = filtre.tri === "date" && filtre.sens > 0;
    corps.append(mobile() ? h("ul", { class: "lst-liste lst-dossiers-liste" }, vus.map(ligneTelephone)) : tableauBureau(vus, parJour, lignes));
    if (lignes.length > limite) corps.append(h("p", { class: "lst-plus" }, h("button", { class: "secondaire", type: "button", onclick: () => ((limite += PAGE), dessiner()) }, tr("Afficher plus ({x} restants)", { x: lignes.length - limite }))));
    else if (lignes.length > PAGE) corps.append(h("p", { class: "aide lst-plus" }, tr("{n} dossiers affichés.", { n: lignes.length })));
    apresDessin(lignes.map((x) => x.r));
  }

  // Filtre, tri et totaux : au téléphone dans la bande collée sous l'en-tête ; au bureau, les boutons au-dessus du tableau (le pied dit les totaux).
  function dessinerOutils(toutes, lignes) {
    const compte = ([, , garde]) => toutes.filter((x) => garde(x.r, x)).length;
    const f = filtresDe();
    const opt = (g) => (x) => ({ valeur: x[0], libelle: nomFiltre(x), n: compte(x), groupe: g });
    const somme = h("div", { class: "lst-somme", role: "status" }, ...sommeTexte(lignes, { court: true }));
    remplir(outilsTel, 
      chercheTel,
      h(
        "div",
        { class: "lst-rangee" },
        choixListe({ id: "filtre-choix", libelle: tr("Filtrer"), options: [...f.principaux.map(opt("")), ...f.autres.map(opt(tr("Autres filtres")))], valeur: filtre.onglet, neutre: "tous", onchange: choisirFiltre }),
        choixListe({ id: "tri-choix", libelle: tr("Trier"), options: [...trisDe().map((k) => ({ valeur: k, libelle: tr(TRIS[k]) })), ...colonnesDe("dossiers", contexteListes()).filter((c) => c.extra && (c.cle === filtre.tri || colonnes().some((x) => x.cle === c.cle))).map((c) => ({ valeur: c.cle, libelle: c.titre }))], valeur: filtre.tri, onchange: (v) => ((filtre.sens = 1), (filtre.tri = v), majUrl(), dessiner()) })
      ),
      voir || groupee ? h("div", { class: "lst-somme-ligne" }, voir ? somme : h("span"), boutonPlusieurs()) : null
    );
    remplir(filtresBureau, 
      h(
        "div",
        { class: "lst-filtres-ligne" },
        filtresBoutons({ libelle: tr("Filtrer"), principaux: f.principaux.map(opt("")), autres: f.autres.map(opt("")), valeur: filtre.onglet, onchange: choisirFiltre }),
        boutonPlusieurs()
      ),
      filtre.q.trim() && filtre.onglet !== "tous" ? h("p", { class: "aide lst-aide", role: "status" }, tr("La recherche porte sur tous les dossiers, quel que soit l'onglet.")) : null
    );
  }

  const colonnes = () => colonnesChoisies(cleListe(), "dossiers", contexteListes());

  // Le texte des totaux : « 43 dossiers · Reste à payer THB 55'600 · À rembourser THB 1'200 » (sans le droit de voir les montants : le nombre).
  function sommeTexte(lignes, { court = false } = {}) {
    const nb = taxi ? pluriel(lignes.length, N_("{n} course"), N_("{n} courses")) : pluriel(lignes.length, N_("{n} dossier"), N_("{n} dossiers"));
    const bouts = [h("span", { class: "lst-nb" }, nb)];
    if (!voir) return bouts;
    for (const s of sommesListe(lignes.map((x) => x.r), { taxi })) {
      if (s.prix) bouts.push(h("span", null, tr("Prix des courses non annulées"), " ", h("strong", null, formatMontant(s.prix, s.devise))));
      if (s.reste) bouts.push(h("span", { class: "du" }, tr("Reste à payer"), " ", h("strong", null, formatMontant(s.reste, s.devise))));
      if (s.rendre) bouts.push(h("span", { class: "alerte" }, tr("À rembourser"), " ", h("strong", null, formatMontant(s.rendre, s.devise))));
    }
    // Au téléphone, seul ce qui reste à faire est gardé : le nombre s'efface quand il y a un montant.
    if (court && bouts.length > 1) bouts.shift();
    return bouts;
  }

  const ajouts = (x) => {
    const textes = colonnes().filter((c) => c.extra).map((c) => texteCourt(c, x)).filter(Boolean);
    return textes.length ? h("span", { class: "l2 doux" }, textes.join(" · ")) : null;
  };

  // ---- Téléphone : une ligne par dossier ----
  function ligneTelephone(x) {
    const { r, i } = x;
    const d = r.dossier;
    const fermeL = ferme(r);
    let bas = null;
    if (taxi) bas = r.statut === "annule" ? h("span", { class: "alerte" }, statutRenomme("dossier", "annule") || tr("Annulée")) : finCourse(r) && finCourse(r) < x.ajd ? h("span", null, tr("Course passée")) : h("span", null, tr("À venir"));
    else if (x.retard) bas = h("span", { class: "alerte" }, tr("En retard"));
    else if (fermeL && aRendre(d) > 0) bas = h("span", { class: "alerte" }, nomStatutDossier(r.statut));
    const montant = r.total || r.surPlace;
    const devis = r.statut === "brouillon" || r.statut === "devis_envoye";
    const total = !taxi && voir && montant ? h("span", { class: "tot" }, h("small", null, devis ? tr("Montant du devis") : tr("total")), " ", h("span", null, agence ? formatMontant(montant, r.devise) : chiffre(montant, r.devise))) : null;
    const quand = i.date ? (agence ? formatDate(i.date) : [jourRelatif(i.date, x.ajd), i.heure].filter(Boolean).join(" ")) : tr("Date à fixer");
    const lien = h(
      "a",
      { href: `#/dossier/${d.id}`, class: fermeL ? "annulee" : null, "data-dossier-lien": d.id, onclick: () => (filtre.sel = d.id) },
      h("span", { class: "l1" }, h("strong", null, nomClient(r.client)), motArgent(x, voir)),
      i.titre ? h("span", { class: "l2" }, i.titre, i.autres ? ` +${i.autres}` : "") : null,
      ajouts(x),
      h("span", { class: "l3" }, h("span", { class: "l3-g" }, h("span", null, quand), bas), total)
    );
    return h("li", { class: choixMultiple ? "avec-case" : null }, choixMultiple ? cocher(r) : null, lien);
  }

  // ---- Bureau : le tableau dense dans sa boîte, groupé par jour quand il est trié par date ----
  function tableauBureau(vus, parJour, lignes) {
    const droit = { dossiers: peut("dossiers.ecrire"), docs: peut("documents.ecrire"), paiements: peut("paiements.ecrire"), finances: voir };
    const tri = (libelle, cle, classe, titre) => thTri({ libelle, cle, tri: filtre.tri, sens: filtre.sens, onclick: choisirTri, classe, titre });
    // La devise dans l'en-tête seulement quand toutes les lignes l'ont ; sinon chaque montant dit la sienne.
    const devises = new Set(vus.map((x) => x.r.devise || ""));
    const devise = devises.size === 1 ? [...devises][0] : "";
    const unique = devises.size === 1;
    const montant = (n, dev) => (agence || !unique ? formatMontant(n, dev) : chiffre(n, dev));
    const cols = [];
    const dispo = {};
    if (choixMultiple) cols.push([h("th", { scope: "col", class: "col-case" }, h("label", { class: "case-zone" }, h("input", { type: "checkbox", "aria-label": tr("Sélectionner les dossiers affichés"), checked: vus.every((x) => selection.has(x.r.dossier.id)), onchange: (e) => { vus.forEach((x) => (e.target.checked ? selection.add(x.r.dossier.id) : selection.delete(x.r.dossier.id))); majBarre(); dessiner(); } }))), (x) => h("td", { class: "col-case" }, cocher(x.r))]);
    if (agence) dispo.ref = ([h("th", { scope: "col", class: "col-ref" }, tr("Réf.")), (x) => h("td", { class: "col-ref doux" }, x.r.dossier.ref)]);
    dispo.client = ([tri(tr("Client"), "client", "col-client", tr("Client (A à Z)")), (x) => h("td", { class: "col-client" }, h("a", { class: "fort", href: `#/dossier/${x.r.dossier.id}` }, nomClient(x.r.client)), agence ? null : h("small", { class: "ref-sous", title: x.r.dossier.ref }, refCourte(x.r.dossier.ref)))]);
    dispo.intitule = ([h("th", { scope: "col", class: "col-intitule" }, taxi ? tr("Course") : agence ? tr("Voyage") : tr("Prestation")), (x) => h("td", { class: "col-intitule" }, x.i.titre || "—", x.i.autres ? h("span", { class: "plus-n", title: pluriel(x.i.autres, N_("{n} autre service"), N_("{n} autres services")) }, ` +${x.i.autres}`) : null)]);
    dispo.date = ([tri(agence ? tr("Départ") : tr("Date"), agence ? "depart" : "date", "col-date", agence ? tr("Départ le plus proche") : null), (x) => h("td", { class: "col-date" }, ...celluleDate(x, parJour))]);
    dispo.statut = ([h("th", { scope: "col", class: "col-statut" }, tr("Statut")), (x) => h("td", { class: "col-statut" }, statutCourt(x))]);
    // Taxi (maquette D) : la confirmation de réservation envoyée au client, et pour qui voit les nets l'état de la commission du chauffeur.
    if (taxi) dispo.confirmation = ([h("th", { scope: "col", class: "col-conf" }, tr("Confirmation")), (x) => h("td", { class: "col-conf" }, confirmationCourse(x))]);
    if (taxi && peut("partenaires.nets")) dispo.commission = ([h("th", { scope: "col", class: "col-com" }, tr("Commission")), (x) => h("td", { class: "col-com" }, commissionCourse(x))]);
    if (voir) {
      dispo.total = ([tri(taxi ? (devise ? tr("Prix {devise}", { devise }) : tr("Prix")) : agence || !devise ? tr("Total") : tr("Total {devise}", { devise }), "total", "montant col-total"), (x) => h("td", { class: "montant col-total" }, ...celluleTotal(x, montant))]);
      if (!taxi) dispo.reste = ([tri(tr("Reste à payer"), "reste", "montant col-reste"), (x) => h("td", { class: "montant col-reste" }, ...celluleReste(x, montant))]);
    }
    if (!taxi) dispo.etape = ([h("th", { scope: "col", class: "col-etape" }, tr("Prochaine étape")), (x) => h("td", { class: "col-etape" }, prochaineEtape(x, x.services, droit))]);
    // Les colonnes choisies, dans leur ordre ; les colonnes ajoutées se lisent dans ecrans-listes-calc.mjs.
    for (const c of colonnes()) {
      const col = c.extra ? [tri(c.titre, c.cle, "col-extra"), (x) => h("td", { class: "col-extra" }, c.texte(x))] : dispo[c.cle];
      if (col) cols.push(col);
    }
    const nbCols = cols.length;
    let avant = null;
    const corpsT = [];
    for (const x of vus) {
      if (parJour) {
        const t = trancheDate(x.i.date, x.ajd, demainDe(x.ajd));
        if (t !== avant) {
          const nom = t === "today" ? `${tr("Aujourd'hui")}, ${jourLong(x.ajd)}` : t === "tomorrow" ? `${tr("Demain")}, ${jourLong(demainDe(x.ajd))}` : tr(LIBELLE_TRANCHE[t]);
          corpsT.push(h("tr", { class: "groupe" }, h("th", { colspan: String(nbCols), scope: "rowgroup" }, nom)));
          avant = t;
        }
      }
      corpsT.push(h("tr", { class: `ligne ligne-dossier${ferme(x.r) ? " annulee" : ""}`, "data-dossier": x.r.dossier.id }, cols.map(([, td]) => td(x))));
    }
    return h(
      "div",
      { class: "lst-tableau" },
      h("div", { class: "lst-boite avec-pied" }, h("table", { class: `lst-table tableau-dossiers ${taxi ? "type-tx" : agence ? "type-ag" : "type-ex"}${unique ? "" : " multi-devise"}` }, h("thead", null, h("tr", null, cols.map(([th]) => th))), h("tbody", null, corpsT))),
      h("div", { class: "lst-pied pied-liste", role: "status" }, ...sommeTexte(lignes))
    );
  }
  // L'état d'envoi de la confirmation (le voucher de la course) : envoyée, à envoyer (la fiche l'envoie), non envoyée (course passée), annulée.
  function confirmationCourse(x) {
    const vivantes = x.services.filter((s) => s.statut !== "annule");
    if (x.r.statut === "annule" || !vivantes.length) return h("span", { class: "alerte" }, statutRenomme("dossier", "annule") || tr("Annulée"));
    const parti = vivantes.every((s) => s.details && s.details.envois && s.details.envois.client);
    if (parti) return h("span", { class: "doux" }, tr("Envoyée"));
    const passee = finCourse(x.r) && finCourse(x.r) < x.ajd;
    return passee ? h("span", { class: "doux" }, tr("Non envoyée")) : h("a", { class: "lst-etape du", "data-etape": "voucher", href: `#/dossier/${x.r.dossier.id}` }, tr("À envoyer"));
  }
  // La commission du chauffeur, avec les règles de taxi-calc.mjs (celles de Taxi hier) : seulement une course payée sur place ; avant la course
  // « Sans commission » quand tout est noté à 0 ; « Après la course » ; reçue ; montant annoncé et pas encore reçu (« À recevoir ») ; demandée ; sinon « À demander », en lien vers
  // Aujourd'hui seulement quand Taxi hier la liste (commissionsADemander, fenêtre de jours des réglages).
  function commissionCourse(x) {
    if (x.r.statut === "annule") return "";
    const courses = x.services.filter((s) => s.statut !== "annule" && s.paye_sur_place);
    if (!courses.length) return "";
    const netDe = (s) => (etat.db.reservations_nets || []).find((y) => y.reservation_id === s.id) || null;
    const lignes = courses.map((s) => ({ s, n: netDe(s) || {} }));
    if (lignes.every(({ n }) => commissionNulle(n) && !n.commission_recue_le)) return h("span", { class: "doux" }, tr("Sans commission"));
    if (!courses.every((s) => s.date_service && s.date_service < x.ajd)) return h("span", { class: "doux" }, tr("Après la course"));
    if (lignes.every(({ n }) => n.commission_recue_le || commissionNulle(n))) return h("span", { class: "doux" }, tr("Reçue"));
    if (lignes.every(({ n }) => n.commission_recue_le || (n.commission_prevue !== null && n.commission_prevue !== undefined))) return h("span", { class: "du" }, tr("À recevoir"));
    if (lignes.some(({ s }) => s.details && s.details.commission_demandee_le)) return h("span", { class: "doux" }, tr("Demandée"));
    const listee = commissionsADemander(courses, x.ajd, { netDe, jours: joursCommission(reglages()) }).some((y) => !y.saisie);
    // Hors de la fenêtre de Taxi hier (réglage « jours_commission ») : plus rien à demander d'ici.
    return listee ? h("a", { class: "lst-etape du", href: "#/", title: tr("Commissions à demander, sur Aujourd'hui") }, tr("À demander")) : "";
  }
  const jourLong = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeActive(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  function celluleDate(x, parJour) {
    const { i } = x;
    if (!i.date) return [h("span", { class: "du" }, tr("À fixer"))];
    if (agence) return [h("span", null, formatDate(i.date))];
    if (parJour && (i.date === x.ajd || i.date === demainDe(x.ajd))) return [h("span", null, i.heure || "")];
    return [h("span", { class: i.date < x.ajd ? "doux" : null }, jourRelatif(i.date, x.ajd)), i.heure ? h("small", null, i.heure) : null];
  }
  function celluleTotal(x, montant) {
    const r = x.r;
    if (taxi) return [montant(r.total || r.surPlace || x.i.prix || 0, r.devise)];
    const devis = r.statut === "brouillon" || r.statut === "devis_envoye";
    if (!r.total && r.surPlace) return [h("span", { class: "doux" }, montant(r.surPlace, r.devise)), h("small", null, tr("sur place"))];
    return [r.total ? montant(r.total, r.devise) : "", devis && r.total ? h("small", null, tr("Montant du devis")) : null, r.total && r.surPlace && !ferme(r) ? h("small", null, tr("+ {montant} sur place", { montant: montant(r.surPlace, r.devise) })) : null];
  }
  // Le reste n'est dû que d'un dossier accepté : un devis n'a pas de reste à payer.
  function celluleReste(x, montant) {
    const r = x.r;
    const rendre = aRendre(r.dossier);
    if (rendre > 0) return [h("strong", { class: "alerte" }, montant(rendre, r.devise)), h("small", { class: "alerte" }, tr("à rembourser"))];
    if (accepte(r) && r.reste > 0) return [h("strong", { class: x.retard ? "alerte" : "du" }, montant(r.reste, r.devise)), x.retard ? h("small", { class: "alerte" }, tr("En retard")) : null];
    return [];
  }

  // ---- Par date : les services (ou les courses) à venir, jour par jour ----
  function dessinerParDate() {
    const ajd = aujourdhui();
    const q = filtre.q.trim();
    remplir(outilsTel, chercheTel);
    remplir(filtresBureau, );
    const rs = resumes();
    const parId = new Map(rs.map((r) => [r.dossier.id, r]));
    const trouves = q ? new Set(recherche.lignesTrouvees(rs, q, { reservations: etat.db.reservations, avecLieux: true, entiteId: etat.entiteId, nomClient }).map((r) => r.dossier.id)) : null;
    const items = (etat.db.reservations || [])
      .filter((s) => parId.has(s.dossier_id) && (!s.date_service || s.date_service >= ajd) && (!trouves || trouves.has(s.dossier_id)))
      .map((s) => ({ s, r: parId.get(s.dossier_id), annule: s.statut === "annule" || !!parId.get(s.dossier_id).dossier.annule }))
      .sort((a, b) => ((a.s.date_service || "9999") + (a.s.heure_pickup || "")).localeCompare((b.s.date_service || "9999") + (b.s.heure_pickup || "")));
    poserOrigine({ libelle: nomOrigine, href: "#/dossiers?vue=date", ids: [...new Set(items.map((x) => x.r.dossier.id))] });
    if (!items.length) {
      corps.append(h("div", { class: "lst-vide" }, h("p", null, q ? tr("Aucun dossier ne correspond à « {recherche} »", { recherche: q }) : taxi ? tr("Aucune course à venir") : tr("Aucun service à venir")), h("a", { class: "bouton secondaire", href: "#/reservations" }, tr("Toutes les réservations"))));
      apresDessin([]);
      return;
    }
    const vus = items.slice(0, limite * 4);
    const jours = [...new Set(vus.map((x) => x.s.date_service || ""))];
    const partenaire = (id) => ((etat.db.partenaires || []).find((p) => p.id === id) || {}).nom || "";
    const titreJour = (j) => (j ? (j === ajd || j === demainDe(ajd) ? `${jourRelatif(j, ajd)}, ${jourLong(j)}` : jourRelatif(j, ajd)) : tr("Date à fixer"));
    // Seuls les services qui ont un voucher (la même liste que la fiche) en annoncent un.
    const avecVoucher = new Map();
    const aVoucher = (x) => {
      if (!avecVoucher.has(x.r.dossier.id)) avecVoucher.set(x.r.dossier.id, new Set(vouchersDuDossier(x.r.dossier.id).map((v) => v.reservation.id)));
      return avecVoucher.get(x.r.dossier.id).has(x.s.id);
    };
    const voucher = (x) => {
      if (x.annule) return h("span", { class: "alerte" }, statutRenomme("reservation", "annule") || (taxi ? tr("Annulée") : tr("Annulé")));
      if (excursions && !aVoucher(x)) return h("span", { class: "doux" }, "—");
      if (!x.s.date_service) return h("span", { class: "doux" }, tr("Attend la date"));
      if (!x.s.lieu_pickup) return h("span", { class: "du" }, tr("Lieu à préciser"));
      const parti = !!(x.s.details && x.s.details.envois && x.s.details.envois.client);
      return parti ? h("span", { class: "doux" }, tr("Envoyé")) : h("a", { class: "du lst-lien-voucher", "data-etape": "service", href: `#/dossier/${x.r.dossier.id}` }, tr("À envoyer"));
    };
    const prix = (x) => (voir ? [h("span", { class: "num" }, formatMontant(Number(x.s.montant_vente) || 0, x.r.devise)), x.s.paye_sur_place ? h("small", null, tr("sur place")) : null, !taxi && !x.annule && x.r.reste > 0 && accepte(x.r) ? h("small", { class: "du" }, tr("reste {montant}", { montant: chiffre(x.r.reste, x.r.devise) })) : null, aRendre(x.r.dossier) > 0 ? h("small", { class: "alerte" }, tr("À rembourser {montant}", { montant: chiffre(aRendre(x.r.dossier), x.r.devise) })) : null] : []);
    // Taxi : pas de nom à côté du lieu, les chauffeurs ne sont pas connus (Jérémy, 07.12.2026).
    const detail = (x) => [x.s.lieu_pickup || tr("Lieu à préciser"), taxi ? "" : partenaire(x.s.partenaire_id)].filter(Boolean).join(" · ");
    const contact = (x) => {
      const n = x.r.client ? numerosClient(x.r.client.telephone) : { appel: "", whatsapp: "" };
      const nom = nomClient(x.r.client);
      if (!n.whatsapp) return h("span", { class: "doux lst-sans-num" }, tr("Sans numéro"));
      return h("span", { class: "lst-contact" }, n.whatsapp ? h("a", { class: "bouton secondaire lst-ico", href: `https://wa.me/${n.whatsapp}`, target: "_blank", rel: "noopener", "aria-label": tr("Écrire à {nom} sur WhatsApp", { nom }), title: tr("WhatsApp") }, icone("whatsapp", 18)) : null);
    };
    const groupe = (j) => vus.filter((x) => (x.s.date_service || "") === j);
    if (mobile()) {
      corps.append(
        h(
          "div",
          { class: "lst-jours" },
          jours.map((j) => [
            h("h2", { class: "lst-jour" }, titreJour(j), h("span", { class: "n" }, String(groupe(j).filter((x) => !x.annule).length))),
            h("ul", { class: "lst-liste lst-dep" }, groupe(j).map((x) => h("li", { class: x.annule ? "annulee" : null }, h("div", { class: "lst-ligne" },
              h("a", { class: "dep-corps", href: `#/dossier/${x.r.dossier.id}` }, h("span", { class: "dep-h num" }, x.s.heure_pickup || ""), h("span", { class: "dep-t" }, h("strong", null, nomClient(x.r.client)), h("span", null, x.s.libelle || ""), h("small", null, detail(x))), h("span", { class: "dep-p" }, ...prix(x))),
              h("div", { class: "dep-bas" }, h("span", { class: "dep-v" }, taxi ? tr("Confirmation") : tr("Voucher"), " ", voucher(x)), contact(x))
            ))))
          ])
        )
      );
    } else {
      corps.append(
        h("div", { class: "lst-boite" }, h(
          "table",
          { class: "lst-table lst-services" },
          h("thead", null, h("tr", null, h("th", { scope: "col", class: "col-heure" }, tr("Heure")), h("th", { scope: "col" }, taxi ? tr("Course, prise en charge") : tr("Service, lieu, partenaire")), h("th", { scope: "col", class: "col-client" }, tr("Client")), h("th", { scope: "col", class: "col-voucher" }, taxi ? tr("Confirmation") : tr("Voucher")), h("th", { scope: "col", class: "montant col-prix" }, voir ? (taxi ? tr("Prix") : tr("Prix et reste")) : ""), h("th", { scope: "col", class: "col-contact" }, h("span", { class: "visuellement-cache" }, tr("Contact"))))),
          jours.map((j) => h("tbody", null,
            h("tr", { class: "groupe" }, h("th", { colspan: "6", scope: "rowgroup" }, titreJour(j), h("span", { class: "n" }, String(groupe(j).filter((x) => !x.annule).length)))),
            groupe(j).map((x) => h("tr", { class: `ligne ligne-dossier${x.annule ? " annulee" : ""}`, "data-dossier": x.r.dossier.id, "data-service": x.s.id },
              h("td", { class: "num col-heure" }, x.s.heure_pickup || ""),
              h("td", null, h("a", { class: "fort", href: `#/dossier/${x.r.dossier.id}` }, x.s.libelle || "—"), h("small", null, detail(x))),
              h("td", { class: "col-client" }, nomClient(x.r.client)),
              h("td", { class: "col-voucher" }, voucher(x)),
              h("td", { class: "montant col-prix" }, ...prix(x)),
              h("td", { class: "col-contact" }, contact(x))
            ))
          ))
        ))
      );
    }
    if (items.length > vus.length) corps.append(h("p", { class: "lst-plus" }, h("button", { class: "secondaire", type: "button", onclick: () => ((limite += PAGE), dessiner()) }, tr("Afficher plus ({x} restants)", { x: items.length - vus.length }))));
    corps.append(h("p", { class: "lst-plus" }, h("a", { href: "#/reservations" }, tr("Toutes les réservations, passées comprises"))));
    apresDessin([...new Set(vus.map((x) => x.r))]);
  }

  // ---- Demandes du site : l'écran des demandes, dans l'onglet de Dossiers ----
  function dessinerDemandes() {
    remplir(outilsTel, );
    remplir(filtresBureau, );
    corps.append(h("p", { class: "aide" }, tr("Chargement…")));
    import("./demandes-site.mjs").then(async (m) => {
      const n = await m.vueDemandesSite({ dansDossiers: true });
      if (racine.isConnected || !corps.isConnected) corps.replaceChildren(n);
    }, (err) => corps.replaceChildren(h("p", { class: "erreur-form" }, err.message)));
  }

  const reprendreTri = () => Object.assign(filtre, triChoisi());
  const barreV = vue !== "liste" ? null : barreVues({
    liste: "dossiers",
    filtres: () => ({ onglet: filtre.onglet, q: filtre.q, tri: { cle: filtre.tri, sens: filtre.sens } }),
    appliquer: (v) => {
      filtre.onglet = (v && v.filtres && v.filtres.onglet) || "tous";
      if (!cles.includes(filtre.onglet)) filtre.onglet = "tous";
      filtre.q = (v && v.filtres && v.filtres.q) || "";
      for (const c of [chercheBureau, chercheTel]) c.querySelector("input").value = filtre.q;
      reprendreTri();
      limite = PAGE;
      majUrl();
      dessiner();
    },
    apres: () => (reprendreTri(), dessiner()),
  });
  dessiner();
  // Les champs de l'agence lus : un tri de départ qui porte sur l'un d'eux peut enfin s'appliquer, sauf si la personne a déjà trié.
  quandChampsPrets("dossiers", () => {
    if (!racine.isConnected) return;
    if ((filtre.tri === "date" || filtre.tri === "depart") && filtre.sens === 1) reprendreTri();
    dessiner();
  });
  majBarre();
  const nouveau = peut("dossiers.ecrire") && vue !== "demandes" ? h("a", { class: "bouton principal petit lst-nouveau", href: "#/dossiers/nouveau" }, tr("Nouveau dossier")) : null;
  ajouter(colonne, [
    teteSection({ titre, onglets, droite: h("div", { class: "lst-droite-bureau" }, chercheBureau, nouveau) }),
    vue === "demandes" ? null : outilsTel,
    filtresBureau,
    barreV ? barreV.noeud : null,
    barre,
    corps,
  ]);
  racine.append(zone);
  return racine;
}
const telephone = () => telephone_ || window.matchMedia(TELEPHONE);
// replaceChildren écrirait « null » pour un élément absent.
const remplir = (el, ...enfants) => el.replaceChildren(...enfants.filter(Boolean));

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
    // Un client choisi ou retiré d'un clic ne passe par aucune frappe dans le formulaire.
    noter();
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

  // Brouillon : quitter l'écran n'efface plus rien (audit du 07.12.2026). La référence et le titre calculés ne sont pas gardés, ils se
  // recalculent ; seuls ceux écrits à la main reviennent.
  const brouillon = brouillonEcran(`nouveau:${etat.session.id}:${etat.entiteId}:${location.hash.split("?")[1] || ""}`);
  const rechercheClient = selClient.noeud.querySelector("input");
  const champsGardes = { civilite: nvCivilite, prenom: nvPrenom, nom: nvNom, adresse: nvAdresse, telephone: nvTel, email: nvEmail, pays, paysLibre, typeDoc, depart, retour };
  const saisieEnCours = () => ({
    client: selClient.valeur,
    nouveau: selClient.nouveau,
    recherche: selClient.valeur ? "" : selClient.nouveau ? selClient.texteSaisi : rechercheClient.value,
    ...Object.fromEntries(Object.entries(champsGardes).map(([k, c]) => [k, c.value])),
    bandeau: bandeauManuel ? bandeau.value : null,
    ref: refManuelle ? ref.value : null,
  });
  let auDepart = null; // posé une fois l'écran prêt : rien ne se garde avant, ni après la création
  function noter() {
    if (auDepart) brouillon.garder(saisieEnCours(), auDepart);
  }
  const oublierBrouillon = () => ((auDepart = null), brouillon.oublier());
  // Pendant l'envoi, pas de brouillon : revenir sur l'écran ne doit pas permettre de créer le dossier deux fois. Il revient si rien n'est créé,
  // sauf quand un brouillon plus récent a été commencé entre-temps.
  let departSuspendu = null;
  const suspendreBrouillon = () => ((departSuspendu = auDepart), oublierBrouillon());
  const reprendreLaGarde = () => {
    if (!departSuspendu || (!formulaire.isConnected && brouillon.lire())) return;
    auDepart = departSuspendu;
    noter();
  };
  function reprendre(v) {
    rechercheClient.value = v.recherche || "";
    if (v.nouveau) selClient.nouveauClient();
    else if (v.client) selClient.choisirId(v.client);
    for (const [k, c] of Object.entries(champsGardes)) if (typeof v[k] === "string") c.value = v[k];
    if (v.bandeau !== null) (bandeau.value = v.bandeau), (bandeauManuel = true);
    majBandeau();
    if (v.ref !== null) (ref.value = v.ref), (refManuelle = true);
  }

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
    suspendreBrouillon();
    let clientCree = "";
    let dossierCree = false;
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
        clientCree = c.id;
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
      dossierCree = true;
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
      if (!dossierCree) {
        reprendreLaGarde();
        // La fiche du client est déjà écrite : on la choisit, un nouvel essai ne la crée pas deux fois.
        if (clientCree) selClient.choisirId(clientCree);
      }
    }
  }

  majClient();
  majBandeau();

  const formulaire = h(
      "form",
      { class: "formulaire formulaire-dossier", onsubmit: creer },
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
      h("div", { class: "actions" }, h("a", { class: "bouton secondaire", href: "#/dossiers", onclick: () => oublierBrouillon() }, tr("Annuler")), bouton)
  );
  // Les réglages de l'agence (« Personnaliser ») : le dossier, et la fiche du client créée ici.
  appliquerFormulaire("dossier", formulaire, { nouveau: true });
  appliquerFormulaire("client", blocNouveau, { nouveau: true, lien: false });
  const depart_ = saisieEnCours();
  const garde = brouillon.lire();
  if (garde) {
    reprendre(garde);
    formulaire.prepend(noteBrouillon(() => (oublierBrouillon(), naviguer(location.hash))));
  }
  auDepart = depart_;
  formulaire.addEventListener("input", noter);
  formulaire.addEventListener("change", noter);

  return h(
    "div",
    { class: "lst lst-nouveau-ecran", "data-titre": tr("Nouveau dossier") },
    teteSection({ titre: tr("Nouveau dossier") }),
    formulaire
  );
}
