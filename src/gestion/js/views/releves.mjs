// Relevés mensuels par partenaire (migration 207) : un document par partenaire et par mois de service, pour la fiduciaire, à la place d'une
// pile de factures. Les factures individuelles continuent d'exister, le relevé les cite. Réservé à « fiduciaire.gerer » et « partenaires.nets ».
// Un mois : #/fiduciaire/releves/2026-11 ; un partenaire : #/fiduciaire/releves/2026-11/<partenaire>.
import { etat } from "../etat.mjs";
import { h, modal, toast, confirmer, puces as fabriquePuces } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { listeChangements } from "./releves-changements.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { texteManque, netAZero } from "../fiduciaire-textes.mjs";
import { relevesDuMois, totauxDuMois, moisVoisin, versementsDe, relevesAllumes, peutVoirReleves, dateCommission } from "../releves-calc.mjs";
import { filtrerReleves, trierReleves, PUCES_RELEVES } from "../releves-liste-calc.mjs";
import { chargerFeuille } from "./liste-filtrable.mjs";
import { somme } from "../liste-filtrable-calc.mjs";
import { moisEn } from "../releves-textes.mjs";
import { feuillesDuMois, classeur, csv } from "../releves-tableur.mjs";
import { phrase, selection, versionAJour, preparerLot, verifierLot, documentPartenaire, documentsDuLot, syntheseDe, fabriquerDocuments, archive } from "../releves-lot.mjs";
import { fabriquerPdfReleves } from "./releves-pdf.mjs";
import { feuilleFacture } from "./fiduciaire-pdf.mjs";
import { ongletsFiduciaire, lienService } from "./fiduciaire-onglets.mjs";
import { boutonsManque, avecSortieEnAttente } from "./fiduciaire-actions.mjs";
import { chargerSortisBanque } from "./paiement-partenaire.mjs";
import { apercuA4, vide } from "./commun.mjs";
import { partageFichiers, partager, enregistrer } from "./partage.mjs";
import { langueActive, tr, N_, pluriel } from "../i18n.mjs";
import { statutRenomme } from "../ecrans-calc.mjs";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ZIP = "application/zip";
// Mise en page du « PDF du mois », retenue sur l'appareil : condensée tant qu'on n'a pas choisi une page par partenaire.
const CLE_MISE_EN_PAGE = "gestion-releves-mise-en-page";
const condenseRetenu = () => {
  try {
    return localStorage.getItem(CLE_MISE_EN_PAGE) !== "separe";
  } catch {
    return true;
  }
};
const retenirMiseEnPage = (valeur) => {
  try {
    localStorage.setItem(CLE_MISE_EN_PAGE, valeur);
  } catch {
    /* navigation privée : le choix vaut jusqu'à la fermeture */
  }
};

// Ce qui est décoché, retenu par entreprise et par mois tant que l'application reste ouverte (R468-07).
const exclusions = new Map();
// La recherche, la puce et le tri de chaque mois, tant que l'application reste ouverte.
const filtresReleves = new Map();
// Un travail en cours vaut pour toute l'application : quitter l'écran et y revenir ne permet pas d'en lancer un second (R468-11).
let enCours = null;

const nomMois = (mois) => {
  const t = new Intl.DateTimeFormat(langueActive() === "en" ? "en-GB" : "fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${mois}-01T00:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// `cx` : l'entreprise montrée (l'active par défaut) ; `integre` : posé par l'écran Comptabilité, qui porte le titre et le mois : { lien(mois, cle), sortie(adresse) }.
export async function vueReleves(moisUrl, cleUrl, { cx = contexteEntreprise(), integre = null } = {}) {
  const { peut, reglages, formatMontant } = cx;
  const id_ = (x) => (integre ? `${x}-${cx.id}` : x);
  // Depuis l'écran Comptabilité, un service s'ouvre dans son entreprise et le retour ramène ici.
  const sortie = (adresse) => (integre ? integre.sortie(adresse) : adresse);
  chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  const racine = h("div", { "data-titre": tr("Relevés par partenaire"), "data-large": true, class: "fiduciaire releves" });
  const titre = h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Relevés par partenaire")), h("p", { class: "sous" }, tr("Un document par partenaire et par mois de service : les services, les factures émises, les commissions reçues et les nets payés."))));
  const bloquer = (t, texte) => {
    racine.replaceChildren(titre, vide(t, texte, h("a", { class: "bouton secondaire", href: "#/fiduciaire" }, tr("Ouvrir l'écran Fiduciaire"))));
    return racine;
  };
  if (!peutVoirReleves(peut, { voitTout: cx.voitTout(), reglages: reglages() })) return bloquer(tr("Accès réservé"), tr("Les relevés montrent les nets payés : ils demandent les droits de gérer la fiduciaire et de voir les nets, sur tous les dossiers d'une entreprise qui a l'écran Fiduciaire."));
  if (!relevesAllumes(reglages())) return bloquer(tr("Relevés éteints"), tr("Allumez-les dans les réglages en bas de l'écran Fiduciaire."));

  const entiteId = cx.id;
  const devise = reglages().devise || "";
  // Sans mois dans l'adresse : le mois qui vient de finir, celui qu'on envoie à la fiduciaire. Le jour de l'organisation, comme la base
  // (jour_organisation), pas celui de l'appareil (relecture R405-06).
  const courant = jourLocal().slice(0, 7);
  const mois = /^\d{4}-(0[1-9]|1[0-2])$/.test(moisUrl || "") ? moisUrl : moisVoisin(courant, -1);
  const cle = cleUrl ? decodeURIComponent(cleUrl) : null;
  const lien = (m, c = null) => integre ? integre.lien(m, c) : `#/fiduciaire/releves/${m}${c ? `/${encodeURIComponent(c)}` : ""}`;
  const m = (v) => formatMontant(v, devise);
  // pret : des PDF fabriqués qui attendent un toucher pour partir au partage (le navigateur refuse un partage lancé longtemps après le geste).
  const etatEcran = { releves: [], factures: [], occupe: false, pret: null, condense: condenseRetenu() };
  const slug = cx.entite().slug;
  if (!exclusions.has(`${entiteId}|${mois}`)) exclusions.set(`${entiteId}|${mois}`, new Set());
  const exclus = exclusions.get(`${entiteId}|${mois}`);
  const progres = h("p", { class: "aide", role: "status" });
  const dire = (texte) => (progres.textContent = texte);
  const nomAffiche = (r) => r.nom || tr("Partenaire sans nom");

  async function charger() {
    const versions = await etat.store.relevesListe(entiteId, mois);
    if (versions === null) return false;
    const [lignes, factures] = await Promise.all([etat.store.releveLignes(entiteId, mois), etat.store.fiduciaireListe()]);
    etatEcran.releves = relevesDuMois(lignes, versions);
    etatEcran.factures = (factures || []).filter((f) => f.entite_id === entiteId);
    return true;
  }

  async function agir(travail, succes) {
    if (etatEcran.occupe || enCours) return;
    let fini;
    enCours = new Promise((ok) => (fini = ok));
    etatEcran.occupe = true;
    etatEcran.pret = null;
    rendre();
    let erreur = null;
    let retour;
    try {
      retour = await travail();
    } catch (err) {
      erreur = err;
    }
    try {
      await charger();
    } catch (err) {
      erreur = erreur || err;
    }
    etatEcran.occupe = false;
    enCours = null;
    fini();
    dire("");
    rendre();
    // Des PDF qui attendent d'être partagés ne restent pas hors de l'écran.
    racine.querySelector(".rel-pret")?.scrollIntoView({ block: "center" });
    if (erreur) toast(erreur.message, true);
    else if (succes) toast(succes(retour));
  }

  // ---- État d'un relevé -------------------------------------------------------------------------------------------
  const libelleEtat = (r) => {
    const e = r.etat;
    if (e.code === "sans_partenaire") return tr("Sans prestataire");
    if (e.code === "envoye") return tr("Envoyé le {date}", { date: formatDate(e.envoyee.envoye_le) });
    if (e.code === "modifie") return e.pret ? tr("Modifié, version {n} à envoyer", { n: e.pret.version }) : tr("Modifié depuis l'envoi");
    if (e.code === "prepare") return tr("Préparé");
    if (e.code === "perime") return tr("À préparer à nouveau");
    return tr("À préparer");
  };
  const badge = (r) => h("span", { class: `rel-etat ${r.etat.code}` }, libelleEtat(r));
  // Un partenaire sans nom ne reste jamais muet : l'écran dit pourquoi et quelles factures le portent.
  const sansNom = (r) => {
    // Clé « nom:… » : le partenaire n'existe que par le destinataire de ses factures.
    const numeros = r.cle.startsWith("nom:") ? r.lignes.flatMap((l) => l.factures.map((f) => f.numero)) : [];
    return numeros.length ? tr("Nom absent des factures {numeros} : à corriger avant l'envoi.", { numeros: numeros.join(", ") }) : tr("Nom absent de la fiche partenaire : à corriger avant l'envoi.");
  };
  const aEnvoyer = (r) => r.etat.pret && r.etat.code !== "envoye";

  // ---- Fichiers ---------------------------------------------------------------------------------------------------
  const sortir = async (fichier, partage) => {
    if (partage && partageFichiers([fichier])) {
      const res = await partager([fichier]);
      if (res !== "ok" && res !== "annule") enregistrer([fichier]);
    } else enregistrer([fichier]);
  };

  const aImprimer = (releve) => versionAJour({ releve, preparer: (c) => etat.store.relevePreparer(entiteId, c, mois), lister: () => etat.store.relevesListe(entiteId, mois) });
  // Les chiffres sont relus au moment d'imprimer : l'écran a pu rester ouvert pendant qu'un montant changeait ailleurs.
  const relire = async () => {
    await charger();
    return etatEcran.releves;
  };
  // Une version qui sort de l'outil (téléchargée ou partagée) peut partir par e-mail : la base la garde telle quelle, « préparer » en
  // créera une nouvelle (relecture R405-02). Noté avant de sortir le fichier.
  const noterTelecharges = async (versions) => {
    for (const v of versions) {
      if (v.envoye_le || v.telecharge_le) continue;
      try {
        await etat.store.releveNoterTelechargement(v.id);
      } catch (err) {
        throw new Error(tr("Relevé de {nom} : {erreur} Aucun fichier n'est sorti. Les versions déjà préparées resserviront au prochain essai.", { nom: (v.contenu.partenaire || {}).nom || tr("Partenaire sans nom"), erreur: phrase(err.message) }));
      }
    }
  };

  async function pdfPartenaire(r, partage = false, ancienne = null) {
    await agir(async () => {
      toast(tr("Préparation du PDF…"));
      // Une version déjà envoyée se retélécharge telle quelle ; sinon le relevé du moment.
      const frais = ancienne ? r : (await relire()).find((x) => x.cle === r.cle);
      if (!frais) throw new Error(tr("Rien à mettre sur ce relevé"));
      const v = ancienne || (await aImprimer(frais));
      const d = documentPartenaire(mois, { releve: frais, version: v });
      const { blob, nom } = await fabriquerPdfReleves(d.demande, d.nom);
      await noterTelecharges([v]);
      await sortir(new File([blob], nom, { type: "application/pdf" }), partage);
    });
  }

  // ---- Le mois en un geste ----------------------------------------------------------------------------------------
  // La sélection au moment du clic : null pour tout le mois (un partenaire apparu depuis l'affichage en fait alors partie).
  const clesChoisies = () => {
    const x = selection(etatEcran.releves, exclus);
    return x.partiel ? x.choisis.map((r) => r.cle) : null;
  };
  const preparer = (cles) => preparerLot({ cles, relire, versionAJour: aImprimer, nomDe: nomAffiche, progres: (i, n) => dire(tr("Préparation des relevés : {i} sur {n}", { i, n })) });
  // Avant de remettre un fichier : le mois est toujours celui qu'on a imprimé, puis les versions sont notées téléchargées (R405-02), puis
  // relues : figées, elles ne peuvent plus être réécrites par un autre onglet entre la vérification et la remise (R468-05).
  const figer = async (prep) => {
    const verifier = () => verifierLot({ ...prep, relire, nomDe: nomAffiche });
    await verifier();
    await noterTelecharges(prep.lot.map((x) => x.version));
    return verifier();
  };

  // Remettre ce qui est fabriqué : au partage, un toucher de plus (le navigateur refuse un partage lancé longtemps après le geste) ; sinon,
  // ou si l'écran a été quitté entre-temps, le fichier de secours est enregistré.
  const proposerPartage = (fichiers, secours, refus) => {
    if (racine.isConnected && partageFichiers(fichiers)) {
      etatEcran.pret = { fichiers, secours };
      return;
    }
    enregistrer([secours]);
    toast(refus);
  };

  async function pdfDuMois(partage = false) {
    const cles = clesChoisies();
    const condense = etatEcran.condense;
    await agir(async () => {
      const prep = await preparer(cles);
      dire(tr("Fabrication du PDF…"));
      const synthese = syntheseDe({ mois, devise, ...prep });
      const { blob, nom } = await fabriquerPdfReleves({ synthese, releves: synthese.releves, condense }, `statements-${mois}-${slug}${prep.partiel ? "-partial" : ""}`);
      await figer(prep);
      const fichier = new File([blob], nom, { type: "application/pdf" });
      if (partage) proposerPartage([fichier], fichier, tr("Ce navigateur ne partage pas ce PDF : il est enregistré à la place."));
      else enregistrer([fichier]);
    });
  }

  // Un PDF par partenaire choisi, la synthèse seule et le classeur, dans une archive ; au partage, les PDF des partenaires un par un.
  async function parPartenaire(partage = false) {
    const cles = clesChoisies();
    await agir(async () => {
      const prep = await preparer(cles);
      const docs = documentsDuLot({ mois, slug, devise, ...prep });
      const pdfs = await fabriquerDocuments({
        documents: [...docs.partenaires, docs.synthese],
        fabriquer: fabriquerPdfReleves,
        progres: (i, n) => dire(i < n ? tr("Fabrication des PDF : {i} sur {n}", { i, n: n - 1 }) : tr("Fabrication de la synthèse…")),
        nomDe: (d) => (d.demande.synthese ? tr("Synthèse du mois") : tr("Relevé de {nom}", { nom: d.demande.releves[0].version.contenu.partenaire.nom || tr("Partenaire sans nom") })),
      });
      // Une seule lecture, celle qui vient d'être vérifiée, sert au classeur.
      const lecture = await figer(prep);
      // Le classeur suit la sélection comme la synthèse : un total partiel ne voisine jamais avec un total du mois entier.
      const dedans = new Set(prep.lot.map((x) => x.releve.cle));
      const suffixe = prep.partiel ? "-partial" : "";
      const feuilles = feuillesDuMois({ releves: prep.partiel ? lecture.filter((r) => dedans.has(r.cle)) : lecture, devise, mois, etat: etatEn, partiel: prep.partiel ? { choisis: prep.lot.length, total: prep.total } : null });
      const octets = await archive([...pdfs, { nom: `statements-${mois}-${slug}${suffixe}.xlsx`, octets: classeur(feuilles) }]);
      const zip = new File([octets], `statements-${mois}-${slug}${suffixe}.zip`, { type: ZIP });
      const n = prep.lot.length;
      if (partage) {
        // Les PDF des partenaires et la synthèse, qui dit si la sélection est partielle (R468-04).
        const fichiers = pdfs.map((f) => new File([f.blob], f.nom, { type: "application/pdf" }));
        proposerPartage(fichiers, zip, tr("Ce navigateur ne partage pas ces PDF ensemble : l'archive est enregistrée à la place."));
        return;
      }
      enregistrer([zip]);
      toast(pluriel(n, "Archive enregistrée avec {n} relevé.", "Archive enregistrée avec {n} relevés."));
    });
  }

  async function envoyerAuPartage() {
    // Un second toucher pendant que la liste de partage s'ouvre ferait échouer le premier envoi.
    if (!etatEcran.pret || etatEcran.partage) return;
    const { fichiers, secours } = etatEcran.pret;
    etatEcran.partage = true;
    const res = await partager(fichiers);
    etatEcran.partage = false;
    if (res === "annule") return;
    if (res !== "ok") {
      enregistrer([secours]);
      toast(secours.type === ZIP ? tr("Le partage n'a pas marché : l'archive est enregistrée à la place.") : tr("Le partage n'a pas marché : le PDF est enregistré à la place."), true);
    }
    etatEcran.pret = null;
    rendre();
  }

  // Le tableur dit les chiffres d'aujourd'hui, avec l'état de chaque relevé.
  const etatEn = (r) => {
    const e = r.etat;
    if (e.code === "envoye") return `Sent ${e.envoyee.envoye_le} (v${e.envoyee.version})`;
    if (e.code === "modifie") return `Changed since version ${e.envoyee.version}`;
    if (e.code === "prepare") return `Prepared, not sent (v${e.pret.version})`;
    return e.code === "sans_partenaire" ? "On no statement" : "Not prepared";
  };
  function tableur(type) {
    const feuilles = feuillesDuMois({ releves: etatEcran.releves, devise, mois, etat: etatEn });
    const nom = `statements-${mois}-${slug}.${type}`;
    const fichier = type === "xlsx" ? new File([classeur(feuilles)], nom, { type: XLSX }) : new File([csv(feuilles[1].lignes)], nom, { type: "text/csv;charset=utf-8" });
    enregistrer([fichier]);
  }

  // ---- Envoi ------------------------------------------------------------------------------------------------------
  function marquer(liste) {
    const jour = jourLocal();
    const champDate = h("input", { type: "date", id: "rel-date-envoi", value: jour, max: jour });
    const fermer = modal(
      tr("Marquer envoyé à la fiduciaire"),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, liste.length === 1 ? tr("Relevé de {nom}, version {n}.", { nom: nomAffiche(liste[0]), n: liste[0].etat.pret.version }) : tr("{n} relevés préparés de {mois}.", { n: liste.length, mois: nomMois(mois) })),
        h("p", { class: "aide" }, tr("Une version envoyée est gardée telle quelle. Un avoir ou un montant corrigé ensuite s'affichera comme une modification.")),
        h("label", { for: "rel-date-envoi" }, tr("Date d'envoi")),
        champDate,
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", { class: "principal", type: "button", onclick: () => { const jour = champDate.value; if (!jour) return toast(tr("La date d'envoi manque"), true); fermer(); agir(() => etat.store.relevesEnvoyer(liste.map((r) => r.etat.pret.id), jour), (n) => pluriel(n, "{n} relevé marqué envoyé.", "{n} relevés marqués envoyés.")); } }, tr("Marquer envoyé")))
      )
    );
  }

  async function retirerEnvoi(r) {
    if (!(await confirmer(tr("Retirer la mention d'envoi du relevé de {nom} ? À faire seulement s'il n'est pas parti.", { nom: nomAffiche(r) }), tr("Retirer"), true))) return;
    agir(() => etat.store.releveRetirerEnvoi(r.etat.envoyee.id), () => tr("Mention d'envoi retirée."));
  }

  function voirFacture(numero) {
    const f = etatEcran.factures.find((x) => x.numero === numero);
    if (!f) return toast(tr("Cette facture n'est pas dans la liste chargée."), true);
    const fermer = modal(f.numero, h("div", { class: "modal-corps" }, apercuA4(() => feuilleFacture(f)).zone, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Fermer")))), { large: true });
  }

  // ---- Morceaux d'écran -------------------------------------------------------------------------------------------
  const barreMois = () =>
    h(
      "div",
      { class: "rel-mois" },
      h("a", { class: "bouton secondaire rel-pas", href: lien(moisVoisin(mois, -1), null), "aria-label": tr("Mois précédent") }, "‹"),
      h("label", { class: "sr-seulement", for: "rel-choix-mois" }, tr("Mois du service")),
      h("select", { id: "rel-choix-mois", onchange: (e) => (location.hash = lien(e.target.value)) }, [...new Set([mois, ...Array.from({ length: 25 }, (_, i) => moisVoisin(courant, 1 - i))])].sort().reverse().map((x) => h("option", { value: x, selected: x === mois }, nomMois(x)))),
      h("a", { class: "bouton secondaire rel-pas", href: lien(moisVoisin(mois, 1), null), "aria-label": tr("Mois suivant") }, "›")
    );

  // Le flux du mois, écrit comme l'opération qu'il est : entrées moins sorties égale solde.
  const flux = (t) =>
    h(
      "section",
      { class: "rel-flux", "aria-label": tr("Flux d'argent du mois") },
      h(
        "div",
        { class: "rel-operation" },
        h("div", { class: "rel-terme" }, h("span", null, tr("Commissions reçues")), h("strong", null, m(t.entrees))),
        h("span", { class: "rel-signe", "aria-hidden": "true" }, "−"),
        h("div", { class: "rel-terme" }, h("span", null, tr("Nets payés")), h("strong", null, m(t.sorties))),
        h("span", { class: "rel-signe", "aria-hidden": "true" }, "="),
        h("div", { class: "rel-terme solde" }, h("span", null, tr("Solde")), h("strong", null, m(t.solde)))
      ),
      h(
        "dl",
        { class: "rel-a-cote" },
        [[tr("Part de l'agence"), m(t.part)], [tr("Facturé, avoirs déduits"), m(t.facture)], [tr("Reste à payer aux partenaires"), m(t.reste_net)], [tr("Commissions à recevoir"), m(t.reste_commission)]].map(([a, b]) => h("div", null, h("dt", null, a), h("dd", null, b)))
      )
    );

  const choisir = (changer, focus = null) => {
    changer();
    etatEcran.pret = null;
    rendre();
    if (focus) document.getElementById(focus)?.focus();
  };
  function vueMois() {
    const liste = etatEcran.releves;
    const { avec, choisis, partiel } = selection(liste, exclus);
    const prets = choisis.filter(aEnvoyer);
    const modifies = avec.filter((r) => r.etat.code === "modifie").length;
    const total = totauxDuMois(liste);
    // Recherche, état et tri : ils ne changent que l'affichage. La sélection (cases, boutons PDF, Excel) reste celle du mois entier : un relevé coché
    // et masqué par le filtre reste choisi, et l'écran le dit.
    const cleFiltre = `${cx.id}|${mois}`;
    const fl = filtresReleves.get(cleFiltre) || { recherche: "", puce: "", cle: "nom", sens: 1 };
    filtresReleves.set(cleFiltre, fl);
    if (fl.puce && !PUCES_RELEVES.includes(fl.puce)) fl.puce = "";
    const visibles = trierReleves(filtrerReleves(liste, fl), fl);
    const masques = choisis.filter((r) => !visibles.includes(r)).length;
    // Tant qu'un relevé choisi est masqué par le filtre, les boutons qui impriment ou marquent « envoyé » restent éteints : jamais d'action sur ce qu'on ne voit pas.
    const rien = etatEcran.occupe || !choisis.length || masques > 0;
    const filtreActif = !!(fl.recherche.trim() || fl.puce);
    const compteDe = (puce) => filtrerReleves(liste, { recherche: fl.recherche, puce }).length;
    const nomsPuces = { "": tr("Tous"), a_preparer: tr("À préparer"), prepares: tr("Préparés"), envoyes: tr("Envoyés"), a_revoir: tr("À revoir") };
    const idRecherche = id_("rel-recherche");
    const effacerFiltres = () => { fl.recherche = ""; fl.puce = ""; rendre(); };
    const TRIS = [["nom", N_("Partenaire")], ["solde", N_("Solde")], ["part", N_("Part agence")], ["services", N_("Services")], ["etat", N_("Relevé")]];
    const barreFiltres = liste.length < 2 ? null : h(
      "div",
      { class: "rel-filtres" },
      h("label", { class: "fid-filtre fid-recherche", for: idRecherche }, h("span", null, tr("Rechercher")), h("input", { id: idRecherche, type: "search", value: fl.recherche, placeholder: tr("Partenaire, client, service"), autocomplete: "off", oninput: (e) => { fl.recherche = e.target.value; const pos = e.target.selectionStart; rendre(); const champ = document.getElementById(idRecherche); if (champ) { champ.focus(); try { champ.setSelectionRange(pos, pos); } catch { /* type sans curseur */ } } } })),
      h("label", { class: "fid-filtre", for: id_("rel-tri") }, h("span", null, tr("Trier par")), h("select", { id: id_("rel-tri"), onchange: (e) => { const [cle, sens] = e.target.value.split(":"); fl.cle = cle; fl.sens = Number(sens); rendre(); } }, TRIS.flatMap(([cle, libelle]) => [[cle, 1, tr("{colonne}, croissant", { colonne: tr(libelle) })], [cle, -1, tr("{colonne}, décroissant", { colonne: tr(libelle) })]]).map(([cle, sens, texte]) => h("option", { value: `${cle}:${sens}`, selected: fl.cle === cle && fl.sens === sens }, texte)))),
      fabriquePuces({ libelle: tr("État du relevé"), valeur: fl.puce, options: ["", ...PUCES_RELEVES].map((v) => ({ valeur: v, libelle: nomsPuces[v], nombre: compteDe(v) })), onchange: (v) => { fl.puce = v; rendre(); } }).noeud
    );
    const etatListe = barreFiltres ? h("p", { class: "aide rel-etat-liste", "aria-live": "polite" }, filtreActif ? [tr("{n} sur {total}", { n: visibles.length, total: liste.length }), " · ", h("button", { class: "lien", type: "button", onclick: effacerFiltres }, tr("Effacer les filtres"))] : pluriel(liste.length, "{n} relevé", "{n} relevés")) : null;
    // Le pied additionne ce qui est affiché, rien d'autre ; les services sans prestataire y comptent s'ils sont affichés.
    const piedListe = visibles.length && barreFiltres ? h("p", { class: "liste-pied rel-pied", "aria-live": "polite" }, h("span", null, pluriel(visibles.length, "{n} relevé dans la liste", "{n} relevés dans la liste")), ...[[tr("Reçu"), "entrees"], [tr("Payé"), "sorties"], [tr("Solde"), "solde"], [tr("Part agence"), "part"]].map(([libelle, cle]) => h("span", null, `${libelle} ${m(somme(visibles, (r) => r.totaux[cle]))}`))) : null;
    if (!liste.length) return [vide(tr("Aucun service en {mois}", { mois: nomMois(mois) }), tr("Les relevés suivent la date du service (sans date : la première facture, sinon le paiement). Choisissez un autre mois."))];
    // La case est à côté du lien, pas dedans : la cocher n'ouvre pas le partenaire.
    const caseDe = (r, i) => {
      if (!r.cle) return h("span", { class: "fid-coche", "aria-hidden": "true" });
      const id = id_(`rel-choix-${i}`);
      return h("label", { class: "fid-coche", for: id }, h("input", { type: "checkbox", id, checked: !exclus.has(r.cle), disabled: etatEcran.occupe, onchange: (e) => choisir(() => (e.target.checked ? exclus.delete(r.cle) : exclus.add(r.cle)), id) }), h("span", { class: "sr-seulement" }, tr("Choisir {nom}", { nom: nomAffiche(r) })));
    };
    const rangee = (r) =>
      h(
        r.cle ? "a" : "div",
        { class: `rel-rangee${r.cle ? "" : " sans"}`, href: r.cle ? lien(mois, r.cle) : null },
        h("span", { class: "rel-nom" }, h("strong", null, r.cle ? nomAffiche(r) : tr("Sans prestataire")), h("small", null, r.cle ? pluriel(r.totaux.services, "{n} service", "{n} services") : pluriel(r.totaux.services, "{n} service sur aucun relevé : ajoutez le prestataire à la réservation", "{n} services sur aucun relevé : ajoutez le prestataire à leur réservation")), r.cle && !r.nom ? h("small", { class: "rel-manque" }, sansNom(r)) : null, r.totaux.sans_facture && r.cle ? h("small", { class: "rel-manque" }, tr("{n} sans facture", { n: r.totaux.sans_facture })) : null),
        [[tr("Reçu"), r.totaux.entrees], [tr("Payé"), r.totaux.sorties], [tr("Solde"), r.totaux.solde], [tr("Part agence"), r.totaux.part]].map(([libelle, v]) => h("span", { class: "rel-valeur" }, h("small", null, libelle), h("span", null, m(v)))),
        h("span", { class: "rel-colonne-etat" }, badge(r))
      );
    return [
      flux(total),
      modifies ? h("p", { class: "rel-alerte", role: "status" }, pluriel(modifies, "{n} relevé envoyé a changé depuis. Ouvrez-le pour voir quoi.", "{n} relevés envoyés ont changé depuis. Ouvrez-les pour voir quoi.")) : null,
      etatEcran.occupe ? progres : null,
      etatEcran.pret
        ? h(
            "div",
            { class: "fid-selection rel-pret", role: "status" },
            h("strong", null, pluriel(etatEcran.pret.fichiers.length, "{n} PDF prêt à partager.", "{n} PDF prêts à partager.")),
            h("button", { class: "principal", type: "button", onclick: envoyerAuPartage }, tr("Ouvrir le partage")),
            h("button", { class: "secondaire", type: "button", onclick: () => enregistrer([etatEcran.pret.secours]) }, etatEcran.pret.secours.type === ZIP ? tr("Enregistrer l'archive") : tr("Enregistrer le PDF"))
          )
        : null,
      masques
        ? h(
            "div",
            { class: "rel-alerte rel-masques", role: "status" },
            h("span", null, pluriel(masques, "{n} relevé choisi est masqué par le filtre : l'impression et « Marquer envoyés » attendent.", "{n} relevés choisis sont masqués par le filtre : l'impression et « Marquer envoyés » attendent.")),
            h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => choisir(() => liste.forEach((r) => r.cle && !visibles.includes(r) && exclus.add(r.cle)), null) }, tr("Ne choisir que les relevés affichés"))
          )
        : null,
      h(
        "div",
        { class: "rel-actions" },
        h("button", { class: "principal", type: "button", disabled: rien, onclick: () => parPartenaire() }, tr("Un PDF par partenaire")),
        h("button", { class: "secondaire", type: "button", disabled: rien, onclick: () => pdfDuMois() }, tr("PDF du mois")),
        partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]) ? h("button", { class: "secondaire", type: "button", disabled: rien, onclick: () => pdfDuMois(true) }, tr("Partager le PDF du mois")) : null,
        partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]) ? h("button", { class: "secondaire", type: "button", disabled: rien, onclick: () => parPartenaire(true) }, tr("Partager les PDF")) : null,
        h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => tableur("xlsx") }, tr("Excel")),
        h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => tableur("csv") }, tr("CSV")),
        prets.length ? h("button", { class: "secondaire rel-fin", type: "button", disabled: etatEcran.occupe || masques > 0, onclick: () => marquer(prets) }, tr("Marquer envoyés ({n})", { n: prets.length })) : null
      ),
      avec.length
        ? h(
            "div",
            { class: "fid-filtres" },
            h(
              "label",
              { class: "fid-filtre", for: id_("rel-mise-en-page") },
              h("span", null, tr("Mise en page du PDF du mois")),
              h(
                "select",
                { id: id_("rel-mise-en-page"), disabled: etatEcran.occupe, onchange: (e) => { etatEcran.condense = e.target.value === "condense"; retenirMiseEnPage(e.target.value); } },
                h("option", { value: "condense", selected: etatEcran.condense }, tr("Condensé, plusieurs partenaires par page")),
                h("option", { value: "separe", selected: !etatEcran.condense }, tr("Une page par partenaire"))
              )
            )
          )
        : null,
      avec.length
        ? h(
            "div",
            { class: "fid-selection" },
            h("button", { class: "lien", type: "button", id: "rel-tout", disabled: etatEcran.occupe || !partiel, onclick: () => choisir(() => exclus.clear(), "rel-rien") }, tr("Tout choisir")),
            h("button", { class: "lien", type: "button", id: "rel-rien", disabled: rien, onclick: () => choisir(() => avec.forEach((r) => exclus.add(r.cle)), "rel-tout") }, tr("Ne rien choisir")),
            h("span", { class: "aide", role: "status" }, choisis.length ? pluriel(choisis.length, "{n} relevé choisi sur {total}", "{n} relevés choisis sur {total}", { total: avec.length }) : tr("Aucun relevé choisi"))
          )
        : null,
      partiel && choisis.length ? h("p", { class: "aide rel-partiel" }, tr("Sélection partielle : la synthèse et le classeur de l'archive ne comptent que les relevés choisis et le disent. Les boutons Excel et CSV gardent le mois entier.")) : null,
      barreFiltres,
      etatListe,
      h("div", { class: "rel-liste" }, h("div", { class: "rel-titres", "aria-hidden": "true" }, [tr("Partenaire"), tr("Reçu"), tr("Payé"), tr("Solde"), tr("Part agence"), tr("Relevé")].map((x) => h("span", null, x))), visibles.map((r, i) => h("div", { class: "rel-ligne" }, caseDe(r, i), rangee(r)))),
      !visibles.length && liste.length ? h("div", { class: "vide" }, h("h2", null, tr("Aucun résultat avec ces filtres")), h("p", null, fl.recherche.trim() ? tr("Rien ne correspond à « {recherche} ».", { recherche: fl.recherche.trim() }) : tr("Essayez d'autres filtres.")), h("button", { class: "secondaire", type: "button", onclick: effacerFiltres }, tr("Effacer les filtres"))) : null,
      piedListe,
    ];
  }

  const blocChangements = (r) => {
    const e = r.etat;
    if (!e.changements.length) return null;
    const envoye = e.code === "modifie";
    return h(
      "section",
      { class: "rel-changements" },
      h("h2", null, envoye ? tr("Ce qui a changé depuis l'envoi du {date}", { date: formatDate(e.envoyee.envoye_le) }) : tr("Ce qui a changé depuis la préparation")),
      h("p", { class: "aide" }, envoye ? tr("La version {n} envoyée reste telle quelle. Téléchargez la nouvelle version, envoyez-la puis marquez-la envoyée.", { n: e.envoyee.version }) : tr("Le PDF se refera avec les chiffres d'aujourd'hui.")),
      listeChangements(e.changements, m)
    );
  };

  const raisons = (l) => l.manque.map((x) => texteManque(x, m(l.reste_net), netAZero(l))).join(" ; ");
  // Le motif d'un service bloqué est un lien vers ce service dans son dossier (relecture R446-03).
  const motif = (l, texte) => {
    const resa = l.manque.length && l.origine === "service" ? cx.db.reservations.find((x) => x.id === l.reservation_id) : null;
    return resa ? h("a", { class: "rel-puce manque rel-puce-lien", href: sortie(lienService(resa)) }, texte) : h("span", { class: "rel-puce manque" }, texte);
  };

  const carteLigne = (brute) => {
    // À l'affichage seulement : le contenu du relevé (PDF, tableur, versions) ne porte pas les sorties de banque.
    const l = avecSortieEnAttente(brute, cx);
    const paiements = versementsDe(l);
    const notes = [];
    if (l.origine === "autre") notes.push(h("span", { class: "rel-puce" }, tr("Prestataire changé : seules ses factures restent ici")));
    if (l.origine === "supprime") notes.push(h("span", { class: "rel-puce" }, tr("Service supprimé : seules ses factures restent ici")));
    if (l.annule) notes.push(h("span", { class: "rel-puce" }, statutRenomme("reservation", "annule") || tr("Annulé")));
    if (l.devise_vente && l.vente_origine !== null && l.vente_origine !== undefined) notes.push(h("span", { class: "rel-puce" }, tr("Vendu {montant}", { montant: cx.formatMontant(l.vente_origine, l.devise_vente) })));
    if (l.signal === "sans_facture") notes.push(motif(l, l.manque.length ? tr("Sans facture : {raison}", { raison: raisons(l) }) : tr("Sans facture")));
    if (l.signal === "ecart") notes.push(motif(l, l.part === null ? (l.manque.length ? tr("Facturé, à revoir : {raison}", { raison: raisons(l) }) : tr("Facturé, à revoir")) : tr("Part {part}, facturé {facture}", { part: m(l.part), facture: m(l.facture) })));
    const donnee = (libelle, ...valeur) => h("div", null, h("dt", null, libelle), h("dd", null, ...valeur));
    const rien = "–";
    return h(
      "article",
      { class: `rel-service${l.signal ? " signale" : ""}${l.annule || l.origine !== "service" ? " gris" : ""}` },
      h(
        "div",
        { class: "rel-service-haut" },
        h("p", { class: "rel-service-meta" }, [l.date_service ? formatDate(l.date_service) : null, l.dossier || null, l.client || null].filter(Boolean).join("  ")),
        h("h3", null, l.libelle),
        notes.length ? h("div", { class: "rel-puces" }, notes) : null,
        // Chaque motif « sans facture » a son action (retour du 02.12.2026) : noter le paiement du prestataire ici même, ou aller à
        // l'écran qui règle le manque. Après un paiement noté, le relevé se relit.
        l.signal ? boutonsManque(l, { cx, vers: sortie, apres: () => charger().then(() => rendre()) }) : null
      ),
      h(
        "dl",
        { class: "rel-donnees" },
        donnee(tr("Vente"), l.origine === "service" && l.vente !== null && l.vente !== undefined ? m(l.vente) : rien),
        // Le montant attendu selon le mode de paiement, et l'autre s'il existe : tout ce que les totaux comptent se voit.
        l.sur_place || l.entree ? donnee(tr("Commission reçue"), l.entree ? m(l.entree) : rien, dateCommission(l) ? h("small", null, formatDate(dateCommission(l))) : null) : null,
        !l.sur_place || paiements.length ? donnee(tr("Net payé"), paiements.length ? paiements.map((p) => h("span", { class: "rel-versement" }, m(p.montant), p.date ? h("small", null, formatDate(p.date)) : null)) : rien) : null,
        donnee(tr("Part agence"), l.origine === "service" && l.part !== null ? m(l.part) : rien),
        donnee(tr("Factures"), l.factures.length ? l.factures.map((f) => h("button", { class: "lien rel-facture", type: "button", onclick: () => voirFacture(f.numero) }, h("span", null, f.numero), h("small", null, m(f.montant)))) : rien)
      )
    );
  };

  function vuePartenaire(r) {
    const e = r.etat;
    const retour = h("a", { class: "rel-retour", href: lien(mois) }, tr("‹ Tous les partenaires de {mois}", { mois: nomMois(mois) }));
    const partageable = partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]);
    const anciennes = r.versions.filter((v) => v.envoye_le);
    return [
      retour,
      h("div", { class: "rel-fiche" }, h("div", null, h("h2", null, nomAffiche(r)), r.nom ? null : h("p", { class: "avertissement" }, sansNom(r)), r.adresse ? h("p", { class: "aide" }, r.adresse) : null), badge(r)),
      flux(r.totaux),
      blocChangements(r),
      h(
        "div",
        { class: "rel-actions" },
        h("button", { class: "principal", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r) }, e.code === "modifie" ? tr("PDF de la nouvelle version") : tr("PDF du relevé")),
        partageable ? h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r, true) }, tr("Partager")) : null,
        e.code === "a_preparer" || e.code === "perime" || (e.code === "modifie" && !e.pret) ? h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => agir(() => etat.store.relevePreparer(entiteId, r.cle, mois), () => tr("Relevé préparé.")) }, tr("Préparer sans télécharger")) : null,
        aEnvoyer(r) ? h("button", { class: "secondaire rel-fin", type: "button", disabled: etatEcran.occupe, onclick: () => marquer([r]) }, tr("Marquer envoyé")) : null,
        e.envoyee && r.versions[0].id === e.envoyee.id ? h("button", { class: "lien rel-fin", type: "button", disabled: etatEcran.occupe, onclick: () => retirerEnvoi(r) }, tr("Retirer la mention d'envoi")) : null
      ),
      r.lignes.length ? h("div", { class: "rel-services" }, r.lignes.map(carteLigne)) : vide(tr("Plus aucun service"), tr("Ce relevé a été envoyé, mais aucun service de ce mois ne revient plus à ce partenaire.")),
      anciennes.length ? h("section", { class: "rel-historique" }, h("h2", null, tr("Versions envoyées")), h("ul", null, anciennes.map((v) => h("li", null, h("span", null, tr("Version {n}, envoyée le {date}", { n: v.version, date: formatDate(v.envoye_le) })), h("button", { class: "lien", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r, false, v) }, tr("Télécharger")))))) : null,
    ];
  }

  function rendre() {
    // Le motif « une sortie en banque attend » dépend des sorties, lues à part : l'écran se redessine une fois quand elles arrivent.
    chargerSortisBanque(rendre, cx);
    const r = cle ? etatEcran.releves.find((x) => x.cle === cle) : null;
    const corps = cle && r ? vuePartenaire(r) : vueMois();
    racine.setAttribute("aria-busy", etatEcran.occupe ? "true" : "false");
    racine.replaceChildren(...[integre ? null : titre, integre ? null : ongletsFiduciaire("releves"), r || integre ? null : barreMois(), ...corps, r ? null : h("p", { class: "aide rel-note" }, tr("Les documents remis à la fiduciaire sont en anglais ({mois}). Le mois suit la date du service ; un service sans date suit sa première facture, sinon son paiement.", { mois: moisEn(mois) }))].filter(Boolean));
  }

  let pret;
  try {
    pret = await charger();
  } catch (err) {
    return bloquer(tr("Relevés indisponibles"), err.message);
  }
  // Revenu pendant un travail lancé depuis un écran quitté : les boutons restent éteints jusqu'à sa fin, puis l'écran se relit.
  if (pret && enCours) {
    etatEcran.occupe = true;
    enCours.then(async () => {
      // Les boutons se rallument même si la relecture échoue (R468-16).
      try {
        await charger();
      } catch (err) {
        toast(err.message, true);
      } finally {
        etatEcran.occupe = false;
        rendre();
      }
    });
  }
  if (!pret) return bloquer(tr("Cette fonction n'est pas encore prête"), tr("La migration 207 de la base n'est pas appliquée. Voir docs/gestion/migration-207-releves-partenaires.sql."));
  rendre();
  return racine;
}
