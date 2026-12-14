import { etat, resumeDossier, modifier, inserer, supprimer, nomClient, naviguer, paiementsRetiresDe, annulationsDe, gardeDe, reglages, peut, equipe, chargerDossier, moduleActif, modeExcursions, modeTaxi, netReservation, estAdmin, clientParId, etiquetteClient, estSuperAdmin } from "../etat.mjs";
import { estBookingConfirmation } from "../taxi-calc.mjs";
import { h, champ, modal, confirmer, toast, num, icone, barreAction, suivreLargeur, erreurChamp, auDessusDesBarres } from "../ui.mjs";
import { formatMontant, formatNombre, montantLigne, formatDate, formatJourMois, aujourdhui, acompteDu, echeanceAcompte, totaux, arrondi, nouvelleRef, tauxVers, acceptationAuPaiement, payeSansFacture } from "../calc.mjs";
import { uid, modesPaiement, CONTENU_DEFAUT } from "../defauts.mjs";
import { patchEnvoi, etatEnvoi, numeroVerrouille, localeEnRetard, ecartRecu } from "../documents-calc.mjs";
// Rendus pour « À faire » d'Aujourd'hui (D5, assemblage) : cet écran est déjà chargé au repos, la colonne n'ajoute aucun module à la demande.
export { etatEnvoi } from "../documents-calc.mjs";
export { factureARenvoyer } from "../dossier-resume-calc.mjs";
import { contenuLocale } from "./facture-locale.mjs";
import { blocChampsPropres, ficheChampsPropres } from "./champs.mjs";
import { langueClient } from "../operations-calc.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { ouvrirFicheClientModal, peutModifierFiche } from "./clients.mjs";
import { sectionTachesDossier } from "./taches.mjs";
import { sectionPieces } from "./pieces.mjs";
import { pastille, vide, sousTitreDossier, resumerEtapes, introuvable, voyageTexte } from "./commun.mjs";
import { lireOrigine, voisins, origineRetenue, rangDeRetour } from "../fiche-origine.mjs";
import { margeDocument, chiffres as numeroDe } from "../partenaires-calc.mjs";
import { supprimerDocument } from "./document-suppression.mjs";
import { ouvrirModification, sectionReservationsDossier, formulaireReservation, jourRelatif } from "./reservations.mjs";
import { etatsServices, datesResume, personnesDossier, commissionDossier, actionSuivante, varianteFacture, factureARenvoyer, etatCommissionCourses } from "../dossier-resume-calc.mjs";
import { MOTIFS_ECART } from "../encaisser-calc.mjs";
import { vouchersDuDossier, imprimerTousLesVouchers } from "./voucher.mjs";
import { envoyerVoucher } from "./voucher-envoi.mjs";
import { aMoi, prenomEquipe } from "../agent-equipe-calc.mjs";
import { envoyerDocument } from "./document-envoi.mjs";
import { numeroVoucher, TITRES_VOUCHER, etatEnvoisVouchers, surPlaceApresAcompte, surPlaceAnnule, personnesTexte } from "../operations-calc.mjs";
import { resumeTrajet } from "../trajet-calc.mjs";
import { ouvrirEnvois } from "./envois-vouchers.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { agentActif } from "../agent-calc.mjs";
import { dossierLie } from "../espace-unifie-calc.mjs";
import { demandesDuDossier } from "../demandes-site-calc.mjs";
import { boutonMessageClient, jourRecu } from "./message-client.mjs";
import { ouvrirSansSuite, rouvrirDevis, baseDistante } from "./sans-suite.mjs";
import { feuilleFiche } from "./fiche-feuille.mjs";
// Les gestes qui demandent un motif (retirer un paiement, garder le reste) se chargent au clic : la fiche ne les porte pas à l'ouverture.
const importerGestesFiche = () => import("./fiche-gestes.mjs");
import { devisePaiement } from "../paiement-devise-calc.mjs";
import { peutClasser, disponible as sansSuiteDisponible } from "../sans-suite-calc.mjs";
import { ouvrirCarnet, baseDistante as baseDistanteCarnet } from "./carnet.mjs";
import { disponible as carnetDisponible, peutNoter } from "../carnet-calc.mjs";
import { typePaiement, paiementEnDouble, ecartASolder, TYPES_PAIEMENT } from "../dossier-gestes-calc.mjs";
import { lireMontant, erreurDatePaiement } from "../montant-calc.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusMontant } from "./champ-montant.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { champApporteur, patchApporteur, blocResumeApporteur } from "./apporteurs.mjs";
import { boutonProposerExcursion } from "./proposer-excursion.mjs";
import { retourEncaisser, CLE_RETOUR } from "../encaisser-calc.mjs";
import { revenirALaCompta, CLE_ADRESSE_COMPTA } from "../retour-compta.mjs";
import { alertesPaiementsDossier } from "./paiement-service.mjs";
import { sectionAPayerDossier, TITRE_A_PAYER, messageRefus } from "./paiement-partenaire.mjs";
import { statutRenomme } from "../ecrans-calc.mjs";
import { appliquerFormulaire } from "./ecrans-formulaires.mjs";

// Paiement d'une course de taxi (MR-03) : un moyen accepté à l'avance et ses frais viennent des réglages (paiement_chauffeur), vides au départ.
const avanceChauffeur = (regl) => {
  const p = regl.paiement_chauffeur || {};
  return { moyen: String(p.avance || "").trim(), pct: Number.isFinite(p.frais_pct) && p.frais_pct > 0 ? p.frais_pct : null };
};
function phrasePaiementChauffeur(regl) {
  const { moyen, pct } = avanceChauffeur(regl);
  if (!moyen) return "";
  return pct ? tr("En espèces, ou par {moyen} avant le transfert avec {pct} % de frais.", { moyen, pct }) : tr("En espèces, ou par {moyen} avant le transfert.", { moyen });
}
function etapeCourse(regl, montant) {
  const { moyen, pct } = avanceChauffeur(regl);
  if (!moyen) return tr("{montant}, payé au chauffeur.", { montant });
  return pct ? tr("{montant}, payé au chauffeur en espèces ou par {moyen} avant le transfert ({pct} % de frais).", { montant, moyen, pct }) : tr("{montant}, payé au chauffeur en espèces ou par {moyen} avant le transfert.", { montant, moyen });
}
// Moyens cités tant qu'une facture d'excursion n'est pas payée (MR-04) : ceux des réglages (dossier.moyens_attente), sinon la liste des moyens
// de l'entreprise sans « Autre ». Virement et espèces ont leur nom court ; un autre moyen garde le nom de la liste.
const NOMS_COURTS = { virement: N_("virement"), especes: N_("espèces") };
function attentePaiement(regl) {
  const liste = (regl.listes && regl.listes.moyens) || [];
  const ids = Array.isArray(regl.dossier && regl.dossier.moyens_attente) ? regl.dossier.moyens_attente : liste.filter((m) => !m.archive && m.id !== "autre").map((m) => m.id);
  const noms = ids.map((id) => (NOMS_COURTS[id] ? tr(NOMS_COURTS[id]) : tr((liste.find((m) => m.id === id) || {}).label || id))).filter(Boolean);
  if (!noms.length) return tr("En attente du paiement.");
  const moyens = noms.length === 1 ? noms[0] : tr("{debut} ou {fin}", { debut: noms.slice(0, -1).join(", "), fin: noms[noms.length - 1] });
  return tr("En attente du paiement ({moyens}).", { moyens });
}

// La fiche a-t-elle été ouverte depuis À encaisser (la note de la liste, datée, porte ce dossier) ?
const retourVersEncaisser = (dossierId) => {
  try {
    return !!retourEncaisser(sessionStorage.getItem(CLE_RETOUR), { dossierId });
  } catch {
    return false;
  }
};

const rafraichir = () => naviguer(location.hash);

// Le dossier vient d'une demande du site : « Demande du site du 19 nov. 2026 » et son message, tel que le client l'a envoyé (19.11.2026).
// Mêmes droits que l'écran des demandes : les lignes ne sont chargées que pour qui peut les lire (lit_demandes_site), avec le module actif.
function blocDemandesSite(d) {
  if (!moduleActif("demandes_site")) return null;
  const demandes = demandesDuDossier(etat.db.demandes_site, d.id);
  if (!demandes.length) return null;
  return h(
    "div",
    { class: "dossier-demandes-site" },
    demandes.map((x) => h("p", { class: "dossier-demande-site" }, h("span", null, tr("Demande du site du {date}", { date: jourRecu(x.created_at) }), x.ref ? ` · ${x.ref}` : ""), boutonMessageClient(x)))
  );
}

const dernier = (docs, type) => docs.filter((d) => d.type === type).sort((a, b) => (a.created_at > b.created_at ? 1 : -1)).pop();

// Les documents et paiements d'un dossier se chargent à son ouverture.
// Espace unifié (migration 63) : « Dossier lié : Taxi T-2026-… » vers l'autre dossier de la même demande, quand la personne peut le lire.
// L'adresse porte l'entreprise du dossier lié : l'ouvrir bascule l'entreprise active (app.mjs).
function lienDossierLie(d) {
  const l = dossierLie(d, etat.brut.dossiers || [], etat.brut.entites || []);
  if (!l) return null;
  return h("p", { class: "dossier-lie" }, icone("dossiers", 16), h("a", { href: `#/dossier/${l.id}?entite=${l.entite_id}` }, tr("Dossier lié : {entreprise} {ref}", { entreprise: l.entreprise, ref: l.ref })));
}

export async function ficheDossier(id) {
  await Promise.all([chargerDossier(id), feuilleFiche()]);
  return ficheDossierVue(id);
}

// Le panneau de la liste des dossiers (dossiers-panneau.mjs) : la même fiche, avec les mêmes gestes, droits et calculs, composée en colonne par
// `composer`. Le dossier doit être chargé (chargerDossier).
export const vuePanneau = (id, composer) => ficheDossierVue(id, composer);

// La visite « Ouvrir le service » déjà ancrée : l'entrée d'historique et l'adresse.
let derniereVisiteVisee = "";

// Ouvre le groupe de la fiche (section au téléphone, onglet au bureau) qui contient `el` avant d'y aller, et le <details> qui le cache
// (relecture de la PR #360 : « Noter un paiement » laissait « Paiements reçus » fermée).
function ouvrirSection(el) {
  const groupe = el.closest(".f-groupe");
  if (groupe && groupe._groupe) groupe._groupe.ouvrir();
  const details = el.tagName === "DETAILS" ? el : el.closest("details");
  if (details) details.open = true;
}

function ficheDossierVue(id, composer = null) {
  const r = resumeDossier(id);
  if (!r) return introuvable(tr("Dossier introuvable"), tr("Il a peut-être été supprimé."), h("a", { class: "bouton secondaire", href: "#/dossiers" }, tr("Retour aux dossiers")));
  const { dossier: d, client, paiements } = r;
  const fm = (n, code) => formatMontant(n, code || r.devise);
  // Nets et commissions : toujours dans la devise de l'entreprise, même pour un dossier vendu dans une autre (migration 217).
  const fe = (n) => formatMontant(n, reglages().devise);
  // Ce que le rôle de la personne permet de faire sur ce dossier.
  const droit = { dossiers: peut("dossiers.ecrire"), docs: peut("documents.ecrire"), paiements: peut("paiements.ecrire"), finances: peut("finances.voir"), supprimer: peut("dossiers.supprimer") };
  // La responsable du dossier (maquette D) : dans « Détails » du rail et dans l'Historique, plus sur la ligne de la référence.
  const responsable = h("span", null);
  const suiviPar = h("div", { hidden: true }, h("dt", null, tr("Suivi par")), h("dd", null));
  equipe().then((gens) => {
    const p = gens.find((x) => x.user_id === d.responsable_id);
    responsable.textContent = p ? tr(" · Responsable : {x}", { x: p.nom || p.email }) : "";
    if (p) (suiviPar.lastChild.textContent = p.nom || p.email), (suiviPar.hidden = false);
  });
  // La conversation de l'onglet Assistant qui a préparé ou touché ce dossier (migration 54) : un lien pour la rouvrir et retrouver le
  // pourquoi d'une heure ou d'un prix. Celles que la base rend (comme dans l'onglet) : les miennes, et pour l'administration de l'entreprise
  // celles de l'équipe (migration 133), dites « Conversation de Nani avec l'assistant ». Seulement si l'agent est allumé ici.
  const lienAgent = h("span", { class: "dossier-agent" });
  if (agentActif(reglages()) && peut("dossiers.ecrire") && peut("partenaires.lire") && etat.store.agentConversationsDuDossier) {
    etat.store.agentConversationsDuDossier(d.id).then((liste) => {
      if (!liste.length) return;
      const premiere = liste[0];
      const moi = (etat.moi && etat.moi.user_id) || "";
      const aUneCollegue = !aMoi(premiere, moi);
      const lien = (prenom) =>
        lienAgent.replaceChildren(
          " · ",
          h("a", { href: `#/agent/${premiere.id}`, title: premiere.titre || "" }, liste.length > 1 ? tr("Conversations avec l'assistant ({n})", { n: liste.length }) : prenom ? tr("Conversation de {prenom} avec l'assistant", { prenom }) : tr("Conversation avec l'assistant"))
        );
      lien("");
      if (aUneCollegue && liste.length === 1) equipe().then((gens) => lien(prenomEquipe(gens, premiere.user_id) || tr("l'équipe")), () => lien(tr("l'équipe")));
    }, () => {});
  }
  const regl = reglages();
  // Un moyen archivé (lot D) garde son nom sur les paiements déjà enregistrés, mais n'est plus proposé pour un nouveau.
  const MOYENS = regl.listes.moyens.map((m) => [m.id, tr(m.label), !!m.archive]);
  const devis = dernier(r.documents, "devis");
  const facture = dernier(r.documents, "facture");
  const locale = dernier(r.documents, "facture_locale");
  // Mode excursions (Secret) : pas de devis, la facture vient en premier, puis les vouchers.
  const excursions = modeExcursions();
  // Mode taxi (VIP Taxi Lanta) : le prix vit sur un document interne jamais montré ; ni facture, ni paiement à enregistrer.
  const taxi = modeTaxi();
  const avecDevis = !excursions && (!!devis || !facture);
  // Acompte figé à l'envoi du devis (r.pct), pas celui des Réglages du jour.
  const acompte = acompteDu(r.total, r.pct ?? regl.conditions.acompte_pct);
  const echeance = echeanceAcompte(d, regl);
  const ajd = aujourdhui();
  // Marge du dossier : total du document qui fait foi moins les nets des lignes de partenaires, pour qui voit les nets. Les nets sont dans
  // la devise de l'entreprise : un document dans une autre devise n'a pas de marge calculable (migration 285).
  const docMarge = [facture || devis].find((x) => x && (x.contenu.devise || regl.devise) === regl.devise) || null;
  const marge = droit.finances && peut("partenaires.nets") && docMarge ? margeDocument(docMarge.contenu, totaux(docMarge.contenu).net) : null;
  const ligneMarge = marge && marge.avecNet ? [[tr("Marge"), fm(marge.marge), `${marge.pct} %${marge.sansNet ? ", " + pluriel(marge.sansNet, N_("ligne sans net connu"), N_("lignes sans net connu")) : ""}`]] : [];
  const reservations = etat.db.reservations.filter((x) => x.dossier_id === d.id && x.statut !== "annule");
  const vouchers = excursions ? vouchersDuDossier(d.id) : [];
  // Une vraie trace d'envoi par voucher (client, prestataire), pas une supposition tirée du paiement.
  // Un voucher modifié depuis son envoi est à renvoyer : l'étape « Vouchers envoyés » ne reste pas cochée (lot B, audit n° 24).
  // « 1 modifié depuis l'envoi, à renvoyer » : un voucher parti puis changé ne compte plus comme envoyé (lot B).
  const aRenvoyerTexte = (e) => (e.aRenvoyer ? pluriel(e.aRenvoyer, N_("{n} modifié depuis l'envoi, à renvoyer"), N_("{n} modifiés depuis l'envoi, à renvoyer")) : "");
  const envoisVouchers = etatEnvoisVouchers(vouchers.map((x) => x.reservation), { modifies: new Set(vouchers.filter((x) => x.envoi && x.envoi.modifie).map((x) => x.reservation.id)) });

  // Étapes du dossier : le statut en découle, ces boutons ne font qu'enregistrer des faits.
  const etape = (fait, titre, detail, action) => h("li", { class: fait ? "etape fait" : "etape" }, h("span", { class: "etape-etat" }, fait ? tr("Fait") : tr("À faire")), h("div", { class: "etape-texte" }, h("strong", null, tr(titre)), detail ? h("span", null, detail) : null), action || null);

  // Un document qui part chez le client se fige : émetteur, banque, devise, acompte (documents-calc.mjs). Le devis fige aussi l'acompte % du dossier.
  const noterEnvoi = async (doc, recu = null) => {
    await modifier("documents", doc.id, patchEnvoi(doc, regl, { date: ajd, paiements, recu }));
    if (doc.type === "devis" && "acompte_pct" in d && d.acompte_pct == null) {
      try {
        await modifier("dossiers", d.id, { acompte_pct: Number(regl.conditions.acompte_pct) || 0 });
      } catch (err) {
        toast(tr("Acompte non figé sur le dossier : {message}", { message: err.message }), true);
      }
    }
  };
  const marquerEnvoye = async () => {
    await noterEnvoi(devis);
    toast(tr("Devis marqué comme envoyé."));
    rafraichir();
  };
  const accepter = () => {
    const date = h("input", { id: "date-accept", type: "date", value: ajd });
    const fermer = modal(
      tr("Le client a accepté le devis"),
      h(
        "form",
        {
          class: "modal-corps",
          onsubmit: async (e) => {
            e.preventDefault();
            await modifier("dossiers", d.id, { accepte_le: date.value });
            fermer();
            toast(tr("Acceptation enregistrée."));
            rafraichir();
          },
        },
        champ(tr("Date d'acceptation"), date, tr("L'acompte est attendu {delai_jours} jours plus tard.", { delai_jours: regl.conditions.delai_jours })),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))
      )
    );
  };
  const creerFacture = async () => {
    // Sans devis (Secret, ou facture recréée après une suppression) : le même gabarit que « Ajouter un service », en anglais pour Secret.
    const base = devis ? structuredClone(devis.contenu) : excursions ? { ...CONTENU_DEFAUT(), colonnes: "total", langue: langueClient(regl) === "en" ? "en" : "", variante: (regl.textes.variantes[0] || {}).id || "", equivalents: { actif: false }, lignes: [] } : { bandeau: d.bandeau, colonnes: "total", lignes: [], equivalents: { actif: false }, pied: "qr", variante: "qr", tva: true };
    base.montant_recu = null;
    // La facture repart sans trace d'envoi du devis ; elle écrit toujours sa devise.
    delete base.fige;
    delete base.envois;
    delete base.source;
    base.devise = base.devise || regl.devise;
    // Les conditions du devis parlent de « la signature du devis » : la facture prend la variante des réglages prévue pour les factures.
    const cond = varianteFacture(regl.textes.variantes, base.variante);
    base.variante = cond.variante;
    const f = await inserer("documents", { dossier_id: d.id, type: "facture", date_emission: ajd, envoye_le: null, updated_at: new Date().toISOString(), contenu: base });
    if (cond.manque && !excursions) toast(tr("Aucune variante de conditions pour les factures dans les réglages : la facture garde celle du devis. Vérifiez la phrase avant l'envoi."), true);
    // Facturer un devis, c'est qu'il est accepté : sans cela le dossier restait « Devis envoyé », hors de « À encaisser » et relancé comme un devis.
    if (devis && !d.accepte_le && !d.annule) {
      try {
        await modifier("dossiers", d.id, { accepte_le: ajd });
      } catch (err) {
        toast(tr("Acceptation non enregistrée : {message}", { message: err.message }), true);
      }
    }
    naviguer(`#/doc/${f.id}`);
  };

  // Facture locale : la même facture dans la devise du pays (bahts) et avec d'autres informations de paiement, pour la comptabilité thaïlandaise.
  // Elle ne compte ni dans le total du dossier ni dans les statistiques.
  const creerLocale = () => {
    const devSource = facture.contenu.devise || regl.devise;
    const devises = [...new Set([regl.devise, ...regl.listes.devises])].filter((x) => x !== devSource);
    const modes = modesPaiement(regl);
    const cible = h("select", { id: "loc-devise", onchange: () => majTaux() }, (devises.length ? devises : [devSource]).map((x) => h("option", { value: x }, x)));
    // La devise proposée d'office vient des réglages (facture_locale.devise, Zwald : reprise de la migration 171), sinon la première autre.
    const deviseLocale = (regl.facture_locale || {}).devise;
    cible.value = deviseLocale && devises.includes(deviseLocale) ? deviseLocale : cible.value;
    const taux = h("input", { id: "loc-taux", type: "number", step: "0.0001", min: "0" });
    const majTaux = () => (taux.value = tauxVers(regl, devSource, cible.value) ?? "");
    majTaux();
    const mode = h("select", { id: "loc-mode" }, modes.map((m) => h("option", { value: m.id }, m.nom)));
    mode.value = modes[modes.length - 1].id;
    const langue = h("select", { id: "loc-langue" }, h("option", { value: "en" }, tr("English")), h("option", { value: "" }, tr("Langue principale")));
    const numero = h("input", { id: "loc-numero", value: `${d.ref}-L` });
    const fermer = modal(
      tr("Créer la facture locale"),
      h(
        "form",
        {
          class: "modal-corps",
          onsubmit: async (e) => {
            e.preventDefault();
            const t = num(taux.value);
            if (!t || t <= 0) return toast(tr("Indiquez le taux de conversion."), true);
            // La facture locale garde l'empreinte de la facture copiée et le taux : si la facture change, l'écart se voit et la copie se recrée.
            const contenu = contenuLocale(facture, { taux: t, devise: cible.value, paiement: mode.value, numero: numero.value.trim(), langue: langue.value });
            const f = await inserer("documents", { dossier_id: d.id, type: "facture_locale", date_emission: facture.date_emission, envoye_le: null, updated_at: new Date().toISOString(), contenu });
            fermer();
            naviguer(`#/doc/${f.id}`);
          },
        },
        h("p", { class: "aide" }, tr("Copie de la facture avec les montants convertis. Vous pouvez ensuite tout corriger ligne par ligne. Les paiements restent sur la facture du client ({devSource}).", { devSource })),
        h("div", { class: "grille-form" }, champ(tr("Devise de la facture locale"), cible), champ(tr("Taux (1 {devSource} = … )", { devSource }), taux, tr("Pré-rempli d'après les réglages, modifiable."))),
        modes.length > 1 ? champ(tr("Informations de paiement"), mode) : null,
        champ(tr("Langue de la facture"), langue, tr("Les titres, libellés et conditions de paiement passent en anglais. Les textes des lignes (intitulés, descriptions) sont copiés tels quels : à traduire dans l'éditeur.")),
        champ(tr("Numéro affiché"), numero, tr("Remplace la référence du dossier sur cette facture.")),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Créer la facture locale")))
      )
    );
  };

  // Une copie du devis pour un nouveau dossier, comme dupliquer une page dans l'ancien fichier.
  const dupliquer = () => {
    const modele = devis || facture;
    if (!modele) return toast(tr("Ce dossier n'a pas encore de document à copier."), true);
    const sel = selecteurClient({ id: "dup-client", libelle: tr("Pour quel client ?"), valeur: d.client_id });
    const fermer = modal(
      tr("Dupliquer ce dossier"),
      h(
        "form",
        {
          class: "modal-corps",
          onsubmit: async (e) => {
            e.preventDefault();
            const cl = clientParId(sel.valeur);
            try {
              const ref = nouvelleRef({ numerotation: regl.numerotation, prenom: cl.prenom, nom: cl.nom, dateIso: ajd, pays: d.pays || "", refsExistantes: etat.db.dossiers.map((x) => x.ref) });
              const nd = await inserer("dossiers", { ref, client_id: cl.id, pays: d.pays, bandeau: d.bandeau, date_depart: null, date_retour: null, accepte_le: null, annule: false, notes: "", entite_id: d.entite_id });
              const contenu = structuredClone(modele.contenu);
              // Une option suit le double de la ligne de son service (relecture de la PR 359).
              const ids = new Map(contenu.lignes.map((l) => [l.id, uid()]));
              contenu.lignes = contenu.lignes.map((l) => ({ ...l, id: ids.get(l.id), ...(l.option_de && ids.has(l.option_de) ? { option_de: ids.get(l.option_de) } : {}) }));
              contenu.montant_recu = null;
              delete contenu.libelle_recu;
              delete contenu.fige;
              delete contenu.envois;
              delete contenu.source;
              delete contenu.numero;
              const nouveau = await inserer("documents", { dossier_id: nd.id, entite_id: d.entite_id, type: "devis", date_emission: ajd, envoye_le: null, updated_at: new Date().toISOString(), contenu });
              fermer();
              toast(tr("Dossier dupliqué. Adaptez maintenant le devis."));
              naviguer(`#/doc/${nouveau.id}`);
            } catch (err) {
              toast(tr("Duplication impossible : {message}", { message: err.message }), true);
            }
          },
        },
        sel.noeud,
        h("p", { class: "aide" }, tr("Le document est copié avec toutes ses lignes, sans paiement ni date d'envoi. Créez d'abord le client s'il n'existe pas encore.")),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Créer la copie")))
      )
    );
  };

  const avecReglages = (f) => (appliquerFormulaire("dossier", f), f);
  const modifierDossier = () => {
    // « Modifier la fiche client » suit le client choisi : corrigé sur place, sans quitter le dossier ni perdre la saisie (Jérémy, 18.11.2026).
    let ficheModifiee = false;
    const selClient = selecteurClient({ id: "m-client", valeur: d.client_id, surChangement: () => majFiche() });
    const boutonFiche = h("button", { class: "lien", type: "button", onclick: () => {
      const c = clientParId(selClient.valeur);
      ouvrirFicheClientModal(c, (maj) => {
        ficheModifiee = true;
        selClient.choisirId(maj.id || c.id);
      });
    } }, tr("Modifier la fiche client"));
    const sigleFiche = h("span", { class: "etiquette-partage" });
    const blocFiche = h("p", { class: "fiche-depuis-dossier" }, boutonFiche, sigleFiche);
    function majFiche() {
      const c = clientParId(selClient.valeur);
      blocFiche.hidden = !peutModifierFiche(c);
      const s = c ? etiquetteClient(c) : "";
      sigleFiche.textContent = s ? tr("fiche {sigle}", { sigle: s }) : "";
      sigleFiche.hidden = !s;
    }
    majFiche();
    const pays = h("input", { id: "m-pays", value: d.pays || "" });
    const depart = h("input", { id: "m-depart", type: "date", value: d.date_depart || "" });
    const retour = h("input", { id: "m-retour", type: "date", value: d.date_retour || "" });
    const accepte = h("input", { id: "m-accepte", type: "date", value: d.accepte_le || "" });
    const respSel = h("select", { id: "m-resp" }, h("option", { value: d.responsable_id || "" }, tr("Chargement…")));
    equipe().then((gens) => {
      respSel.replaceChildren(h("option", { value: "" }, tr("Personne")), ...gens.map((p) => h("option", { value: p.user_id }, p.nom || p.email)));
      respSel.value = d.responsable_id || "";
    });
    const ref = h("input", { id: "m-ref", value: d.ref });
    // Un devis ou une facture est parti avec ce numéro : il ne change plus, sauf par l'administratrice après confirmation.
    const refBloquee = numeroVerrouille(r.documents);
    ref.readOnly = refBloquee;
    const deverrouiller = h("button", { class: "lien", type: "button", hidden: !refBloquee || !estAdmin(), onclick: async () => {
      if (!(await confirmer(tr("Un document est déjà parti chez le client avec le numéro {ref}. Le changer renumérote le devis, la facture et les vouchers de ce dossier : le client aura deux numéros pour le même dossier. Le changer quand même ?", { ref: d.ref }), tr("Changer le numéro"), true))) return;
      ref.readOnly = false;
      deverrouiller.hidden = true;
      ref.focus();
    } }, tr("Changer le numéro"));
    const aideRef = refBloquee ? tr("Document déjà envoyé : le numéro ne change plus.") : null;
    // Apporteur d'affaires (migration 68) : Secret et Taxi seulement, quand l'entreprise a une fiche apporteur.
    const apporteur = excursions ? champApporteur(d) : null;
    // Champs de l'agence (migration 187) : après la grille du dossier, seulement si l'organisation en a.
    const propresD = blocChampsPropres("dossier", d, { ancre: respSel, position: "apres" });
    const fermer = modal(
      tr("Modifier le dossier"),
      avecReglages(h(
        "form",
        {
          class: "modal-corps",
          onsubmit: async (e) => {
            e.preventDefault();
            if (ref.readOnly && ref.value.trim() !== d.ref) ref.value = d.ref;
            if (etat.db.dossiers.some((x) => x.id !== d.id && x.ref === ref.value.trim())) {
              toast(tr("Cette référence existe déjà."), true);
              return;
            }
            if (!propresD.verifier()) return;
            ficheModifiee = false;
            await modifier("dossiers", d.id, { ...(excursions ? { client_id: selClient.valeur || d.client_id, ref: ref.value.trim(), responsable_id: respSel.value || null, ...patchApporteur(apporteur, d) } : { client_id: selClient.valeur || d.client_id, pays: pays.value.trim(), date_depart: depart.value || null, date_retour: retour.value || null, accepte_le: accepte.value || null, ref: ref.value.trim(), responsable_id: respSel.value || null }), ...propresD.valeurs() });
            fermer();
            toast(tr("Dossier modifié."));
            rafraichir();
          },
        },
        selClient.noeud,
        blocFiche,
        excursions ? h("div", { class: "grille-form" }, h("div", null, champ(taxi ? tr("Numéro de réservation") : tr("Numéro de facture"), ref, aideRef), deverrouiller), champ(tr("Responsable"), respSel), apporteur ? apporteur.noeud : null, h("p", { class: "aide pleine-largeur" }, tr("Les dates du dossier sont celles de ses réservations, elles se mettent à jour toutes seules."))) : h("div", { class: "grille-form" }, champ(regl.dossier.libelle_pays || tr("Pays"), pays), h("div", null, champ(tr("Référence"), ref, aideRef), deverrouiller), champ(tr("Début"), depart), champ(tr("Fin"), retour), champ(tr("Date d'acceptation du devis"), accepte, tr("Laissez vide si le client n'a pas encore accepté.")), champ(tr("Responsable du dossier"), respSel, tr("Avec un rôle limité à « ses dossiers », la personne ne voit que ceux dont elle est responsable."))),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))
      )),
      { ferme: () => ficheModifiee && rafraichir() }
    );
  };

  // Paiements
  // Le même montant déjà saisi à trois jours près : on demande avant d'enregistrer un second paiement identique.
  const pasEnDouble = async ({ date, montant }, sauf = null) => {
    const x = paiementEnDouble(paiements, { date, montant }, { sauf });
    return !x || (await confirmer(tr("Un paiement de {montant} du {date} est déjà enregistré sur ce dossier. Enregistrer ce second paiement quand même ?", { montant: fm(x.montant), date: formatDate(x.date) }), tr("Enregistrer les deux")));
  };
  const LIBELLES_TYPE = { acompte: N_("Acompte"), solde: N_("Solde"), ecart: N_("Écart soldé (frais, change)"), autre: N_("Autre"), remboursement: N_("Remboursement") };
  const libelleType = (t) => tr(LIBELLES_TYPE[t] || LIBELLES_TYPE.autre);
  // La date et le montant d'un paiement, au nouveau comme à la correction : jamais dans le futur (jour de l'organisation, comme le paiement
  // partenaire), montant lu par lireMontant. Rend { montant, origine } ou null, la raison alors écrite sous le champ fautif.
  const lirePaiement = ({ date, montant, origine }) => {
    [date, montant, origine].forEach((c) => c && erreurChamp(c, null));
    const quand = erreurDatePaiement(date.value, jourLocal());
    if (quand) {
      erreurChamp(date, quand === "futur" ? tr("La date du paiement ne peut pas être dans le futur.") : tr("Indiquez la date de réception."));
      date.focus();
      return null;
    }
    const lu = lireMontant(montant.value);
    if (!(lu.valeur > 0)) {
      refuserMontant(montant, lu.erreur && lu.erreur !== "vide" ? refusMontant(lu.erreur) : tr("Indiquez un montant supérieur à zéro."));
      return null;
    }
    if (!origine || !origine.value.trim()) return { montant: lu.valeur, origine: null };
    const o = lireMontant(origine.value);
    if (!(o.valeur > 0)) {
      refuserMontant(origine, o.erreur ? refusMontant(o.erreur) : tr("Indiquez un montant supérieur à zéro."));
      return null;
    }
    return { montant: lu.valeur, origine: o.valeur };
  };
  const dateP = h("input", { id: "p-date", type: "date", value: jourLocal(), max: jourLocal(), required: true, onchange: () => erreurChamp(dateP, null) });
  const montantP = entreeMontant({ id: "p-montant", required: true });
  const manque = r.recu < acompte ? arrondi(acompte - r.recu) : Math.max(0, r.reste);
  if (manque > 0) montantP.value = manque;
  // Un remboursement au client s'enregistre comme un paiement négatif : l'encaissé, le reste et les analyses le comptent tout seuls.
  const sensP = h("select", { id: "p-sens", onchange: () => majSens() }, h("option", { value: "recu" }, tr("Paiement reçu")), h("option", { value: "rembourse" }, tr("Remboursement au client")));
  const majSens = () => {
    const rembourse = sensP.value === "rembourse";
    libelleMontantP.textContent = rembourse ? tr("Montant remboursé ({x})", { x: r.devise || regl.devise }) : tr("Montant reçu ({x})", { x: r.devise || regl.devise });
    // Un remboursement propose d'abord ce que la base dit à rendre (annulation ou trop-perçu), sinon tout le reçu.
    montantP.value = rembourse ? (Number(d.a_rembourser) > 0 ? d.a_rembourser : Number(d.trop_percu) > 0 ? d.trop_percu : r.recu > 0 ? r.recu : "") : manque > 0 && !origineD.value ? manque : "";
    erreurChamp(montantP, null);
    comprisP();
    boutonPaiement.textContent = rembourse ? tr("Enregistrer le remboursement") : tr("Enregistrer le paiement");
  };
  const moyenP = h("select", { id: "p-moyen" }, MOYENS.filter(([, , archive]) => !archive).map(([v, l]) => h("option", { value: v }, l)));
  const origineM = entreeMontant({ id: "p-orig-m" });
  // Payé dans une autre devise : rien n'est prérempli, le montant d'origine et son équivalent dans la devise du dossier sont obligatoires (D10, 06.12.2026).
  const origineD = h("select", { id: "p-orig-d", onchange: () => { comprisO(); majDevisePaiement(); } }, ["", ...(reglages().listes.devises || [])].map((v) => h("option", { value: v }, v || tr("Aucune"))));
  const noteP = h("input", { id: "p-note" });
  const boutonPaiement = h("button", { type: "submit", class: "principal" }, tr("Enregistrer le paiement"));
  const champMontantP = champ(tr("Montant reçu ({x})", { x: r.devise || regl.devise }), montantP);
  const libelleMontantP = champMontantP.firstElementChild;
  const formPaiement = h(
    "form",
    {
      class: "formulaire en-ligne",
      id: "form-paiement",
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const rembourse = sensP.value === "rembourse";
        if (!rembourse && !devisePaiementLue({ origineD, origineM, montant: montantP })) return;
        const lu = lirePaiement({ date: dateP, montant: montantP, origine: rembourse ? null : origineM });
        if (!lu) return;
        const { montant } = lu;
        if (rembourse && montant > r.recu) {
          toast(tr("Le remboursement dépasse ce qui a été encaissé ({recu}).", { recu: fm(r.recu) }), true);
          return;
        }
        // Un montant au-delà du reste à payer est le plus souvent une faute de frappe : on demande avant d'enregistrer.
        if (!rembourse && r.total > 0 && arrondi(montant - Math.max(0, r.reste)) > 0 && !(await confirmer(tr("Ce montant dépasse le reste à payer ({reste}). L'enregistrer quand même ?", { reste: fm(Math.max(0, r.reste)) }), tr("Enregistrer")))) return;
        if (!(await pasEnDouble({ date: dateP.value, montant: rembourse ? -montant : montant }))) return;
        boutonPaiement.disabled = true;
        try {
          await inserer("paiements", {
            dossier_id: d.id,
            date: dateP.value,
            montant: rembourse ? -montant : montant,
            type: typePaiement({ montant, recu: r.recu, total: r.total, rembourse }),
            moyen: moyenP.value,
            origine_montant: lu.origine,
            origine_devise: rembourse ? "" : origineD.value,
            note: noteP.value.trim(),
          });
          // Un premier paiement vaut acceptation (sans quoi le dossier soldé reste « devis en attente »).
          const acceptation = acceptationAuPaiement(d, dateP.value, rembourse);
          if (acceptation) await modifier("dossiers", d.id, { accepte_le: acceptation });
          toast(rembourse ? tr("Remboursement enregistré.") : tr("Paiement enregistré."));
          if (fenetrePaiement) fenetrePaiement();
          if (!revenirALaCompta()) rafraichir();
        } catch (err) {
          boutonPaiement.disabled = false;
          // Sans la migration 14, la base refuse un montant négatif.
          toast(rembourse && /check|montant/i.test(err.message) ? tr("La base refuse encore les remboursements : exécutez la migration 14.") : tr("Enregistrement impossible : {message}", { message: err.message }), true);
        }
      },
    },
    h("div", { class: "grille-form" }, champ(tr("Sens du paiement"), sensP), champ(tr("Date de réception"), dateP), champMontantP, champ(tr("Moyen de paiement"), moyenP), champ(tr("Note"), noteP), champ(tr("Payé en autre devise : montant"), origineM), champ(tr("Payé en autre devise : devise"), origineD)),
    h("div", { class: "actions" }, boutonPaiement)
  );
  const comprisP = montrerCompris(montantP, () => r.devise || regl.devise, lireMontant);
  const comprisO = montrerCompris(origineM, () => origineD.value, lireMontant);
  function majDevisePaiement() {
    const autre = sensP.value !== "rembourse" && !!origineD.value;
    libelleMontantP.textContent = sensP.value === "rembourse" ? tr("Montant remboursé ({x})", { x: r.devise || regl.devise }) : autre ? tr("Équivalent en {x}", { x: r.devise || regl.devise }) : tr("Montant reçu ({x})", { x: r.devise || regl.devise });
    // Passer à une autre devise vide le montant prérempli (le reste du dossier n'est pas ce que le client a payé) ; revenir à « Aucune » le remet.
    montantP.value = autre ? "" : sensP.value === "rembourse" ? montantP.value : manque > 0 ? manque : "";
    erreurChamp(montantP, null);
    erreurChamp(origineD, null);
    erreurChamp(origineM, null);
    comprisP();
  }
  // Les contrôles propres à une autre devise, avant la lecture ordinaire des champs : rend false (la raison est écrite sous le champ fautif).
  const devisePaiementLue = (f) => {
    const d = devisePaiement({ devise: f.origineD.value, origine: f.origineM.value, montant: f.montant.value, devisePrincipale: r.devise || regl.devise });
    [f.origineD, f.origineM].forEach((c) => erreurChamp(c, null));
    const mots = d.detail && d.detail !== "vide" && d.detail !== "nul" ? refusMontant(d.detail) : null;
    if (d.erreur === "devise") return erreurChamp(f.origineD, tr("Choisissez la devise payée par le client.")), f.origineD.focus(), false;
    if (d.erreur === "meme_devise") return erreurChamp(f.origineD, tr("C'est la devise du dossier : choisissez « Aucune ».")), f.origineD.focus(), false;
    if (d.erreur === "origine") return refuserMontant(f.origineM, mots || tr("Indiquez le montant payé dans cette devise.")), false;
    if (d.erreur === "equivalent") return refuserMontant(f.montant, mots || tr("Indiquez ce que cela compte en {x}.", { x: r.devise || regl.devise })), false;
    return true;
  };
  // Audit mobile n° 9 : sur téléphone, le formulaire de paiement reste replié derrière un bouton ; chaque chemin vers lui (étape suivante, avancement, ?paiement=1) l'ouvre.
  // Relecture de la PR #360 : replié seulement sous 720 px (comme les sections), affiché comme avant sur ordinateur, et refermable sur téléphone.
  const largePaiement = composer ? { matches: false } : window.matchMedia("(min-width: 720px)");
  let paiementOuvert = false;
  let fenetrePaiement = null;
  const ouvrirFormPaiement = h("button", { class: "secondaire", type: "button", onclick: () => ouvrirPaiement() }, tr("Enregistrer un paiement"));
  const fermerFormPaiement = h("button", { class: "secondaire", type: "button", onclick: () => { paiementOuvert = false; majPaiement(); ouvrirFormPaiement.focus(); } }, tr("Fermer"));
  formPaiement.querySelector(".actions").append(fermerFormPaiement);
  const zonePaiement = h("div", { class: "zone-paiement" }, h("h3", null, tr("Enregistrer un paiement")), formPaiement);
  function majPaiement() {
    const large = largePaiement.matches;
    zonePaiement.hidden = !(large || paiementOuvert);
    ouvrirFormPaiement.hidden = large || paiementOuvert;
    fermerFormPaiement.hidden = large;
  }
  // Rotation ou fenêtre élargie : le formulaire suit la largeur ; l'écoute s'arrête une fois la fiche quittée.
  if (!composer) suivreLargeur("(min-width: 720px)", formPaiement, majPaiement);
  majPaiement();
  const ouvrirPaiement = ({ defiler = true } = {}) => {
    paiementOuvert = true;
    majPaiement();
    // Panneau de la liste : la colonne est étroite, la saisie se fait dans une fenêtre qui dit pour qui et protège ce qui est tapé.
    if (composer) {
      fermerFormPaiement.hidden = true;
      // La fenêtre qui se ferme retire les identifiants de son contenu (mouvement.mjs) : ce formulaire resservira, il les reprend.
      for (const el of zonePaiement.querySelectorAll("[data-id-sortant]")) (el.id = el.getAttribute("data-id-sortant")), el.removeAttribute("data-id-sortant");
      fenetrePaiement = modal(sensP.value === "rembourse" ? tr("Remboursement au client") : tr("Enregistrer un paiement"), h("div", { class: "modal-corps pd-paiement" }, h("p", { class: "aide" }, `${nomClient(client)}, ${d.ref}`), zonePaiement), { ferme: () => ((fenetrePaiement = null), (paiementOuvert = false), majPaiement()) });
      montantP.focus();
      return;
    }
    ouvrirSection(zonePaiement);
    const doux = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (defiler) formPaiement.scrollIntoView({ block: "center", behavior: doux ? "smooth" : "auto" });
    montantP.focus({ preventScroll: true });
    // Le champ du montant au-dessus de la barre d'action et de la barre du bas (téléphone), une fois le défilement fini.
    if (defiler) setTimeout(() => auDessusDesBarres(montantP), doux ? 600 : 0);
  };

  // Corriger un paiement mal saisi (date, montant, type, moyen, note, montant et devise d'origine) sans le supprimer et le ressaisir. Le sens (reçu ou remboursé) ne change pas.
  const corrigerPaiement = (p) => {
    const rembourse = Number(p.montant) < 0;
    const f = {
      date: h("input", { id: "pc-date", type: "date", value: p.date, max: jourLocal(), required: true, onchange: () => erreurChamp(f.date, null) }),
      montant: entreeMontant({ id: "pc-montant", required: true, value: String(Math.abs(Number(p.montant))) }),
      moyen: h("select", { id: "pc-moyen" }, MOYENS.filter(([v, , archive]) => !archive || v === p.moyen).map(([v, l]) => h("option", { value: v }, l))),
      note: h("input", { id: "pc-note", value: p.note || "" }),
      // Le type se corrige (un acompte affiché « Solde », un écart saisi comme paiement) ; un remboursement reste un remboursement.
      type: h("select", { id: "pc-type", disabled: rembourse }, (rembourse ? ["remboursement"] : TYPES_PAIEMENT).map((t) => h("option", { value: t }, libelleType(t)))),
      origineM: entreeMontant({ id: "pc-orig-m", value: p.origine_montant ? String(Number(p.origine_montant)) : "" }),
      origineD: h("select", { id: "pc-orig-d", onchange: () => comprisCorrection() }, [...new Set(["", ...(reglages().listes.devises || []), ...(p.origine_devise ? [p.origine_devise] : [])])].map((v) => h("option", { value: v }, v || tr("Aucune")))),
    };
    f.moyen.value = p.moyen || "";
    f.type.value = rembourse ? "remboursement" : TYPES_PAIEMENT.includes(p.type) ? p.type : "autre";
    const typeInitial = f.type.value;
    f.origineD.value = p.origine_devise || "";
    const enregistrer = h("button", { type: "submit", class: "principal" }, tr("Enregistrer"));
    let comprisCorrection = () => {};
    const fermer = modal(
      rembourse ? tr("Corriger le remboursement") : tr("Corriger le paiement"),
      h(
        "form",
        {
          class: "formulaire",
          novalidate: true,
          onsubmit: async (e) => {
            e.preventDefault();
            if (!rembourse && !devisePaiementLue(f)) return;
            const lu = lirePaiement({ date: f.date, montant: f.montant, origine: rembourse ? null : f.origineM });
            if (!lu) return;
            const { montant } = lu;
            // Même garde-fous que pour un nouveau paiement, en retirant l'ancien montant du calcul.
            const autres = arrondi(r.recu - Number(p.montant));
            if (rembourse && montant > autres) return toast(tr("Le remboursement dépasse ce qui a été encaissé ({recu}).", { recu: fm(autres) }), true);
            if (!rembourse && r.total > 0 && arrondi(autres + montant - r.total) > 0 && !(await confirmer(tr("Avec ce montant, le dossier serait payé au-delà de son total. L'enregistrer quand même ?"), tr("Enregistrer")))) return;
            if ((f.date.value !== p.date || arrondi(montant) !== arrondi(Math.abs(Number(p.montant)))) && !(await pasEnDouble({ date: f.date.value, montant: rembourse ? -montant : montant }, p.id))) return;
            enregistrer.disabled = true;
            try {
              await modifier("paiements", p.id, { date: f.date.value, montant: rembourse ? -montant : montant, moyen: f.moyen.value, note: f.note.value.trim(), ...(f.type.value !== typeInitial ? { type: f.type.value } : {}), origine_montant: lu.origine, origine_devise: rembourse ? "" : f.origineD.value });
              fermer();
              toast(tr("Paiement corrigé."));
              rafraichir();
            } catch (err) {
              enregistrer.disabled = false;
              toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
            }
          },
        },
        h("div", { class: "grille-form" }, champ(tr("Date de réception"), f.date), champ(rembourse ? tr("Montant remboursé ({x})", { x: r.devise || regl.devise }) : tr("Montant reçu ({x})", { x: r.devise || regl.devise }), f.montant), champ(tr("Type"), f.type), champ(tr("Moyen de paiement"), f.moyen), champ(tr("Note"), f.note), rembourse ? null : champ(tr("Payé en autre devise : montant"), f.origineM), rembourse ? null : champ(tr("Payé en autre devise : devise"), f.origineD)),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), enregistrer)
      )
    );
    montrerCompris(f.montant, () => r.devise || regl.devise, lireMontant);
    if (!rembourse) comprisCorrection = montrerCompris(f.origineM, () => f.origineD.value, lireMontant);
  };

  const nomMoyen = (v) => (MOYENS.find(([k]) => k === v) || [0, v])[1];
  // Les paiements retirés restent dans le dossier, barrés, avec leur motif : ils ne comptent dans aucun total (migration 265).
  const retires = droit.finances ? [...paiementsRetiresDe(d.id)].sort((a, b) => (a.date > b.date ? 1 : -1)) : [];
  const ligneRetiree = (p) =>
    h(
      "tr",
      { class: "paiement-retire" },
      h("td", { "data-label": tr("Date") }, h("s", null, formatDate(p.date))),
      h("td", { "data-label": tr("Type") }, h("s", null, libelleType(p.type))),
      h("td", { "data-label": tr("Moyen") }, h("s", null, nomMoyen(p.moyen))),
      h("td", { "data-label": tr("Note") }, h("span", { class: "motif-retrait" }, tr("Retiré le {date} : {motif}", { date: formatDate(String(p.retire_le || "").slice(0, 10)), motif: p.motif }))),
      h("td", { class: "num", "data-label": tr("Montant") }, h("s", null, fm(p.montant))),
      h("td", { class: "action-cellule" }, !droit.paiements ? null : h("button", { class: "lien", type: "button", "aria-label": tr("Rétablir le paiement du {date}", { date: formatDate(p.date) }), onclick: async () => (await importerGestesFiche()).retablirPaiement(p, { apres: rafraichir }) }, tr("Remettre le paiement")))
    );
  const tableauPaiements = paiements.length || retires.length
    ? h(
        "table",
        { class: "tableau simple" },
        h("thead", null, h("tr", null, [tr("Date"), tr("Type"), tr("Moyen"), tr("Note"), tr("Montant"), ""].map((t, i) => h("th", { scope: "col", class: i === 4 ? "num" : null }, t)))),
        h(
          "tbody",
          null,
          [...paiements]
            .sort((a, b) => (a.date > b.date ? 1 : -1))
            .map((p) =>
              h(
                "tr",
                null,
                h("td", { "data-label": tr("Date") }, formatDate(p.date)),
                h("td", { "data-label": tr("Type") }, libelleType(p.type)),
                h("td", { "data-label": tr("Moyen") }, nomMoyen(p.moyen)),
                h("td", { "data-label": tr("Note") }, [p.note, p.origine_montant ? `${p.origine_montant} ${p.origine_devise}` : ""].filter(Boolean).join(", ")),
                h("td", { class: "num", "data-label": tr("Montant") }, fm(p.montant)),
                h(
                  "td",
                  { class: "action-cellule" },
                  !droit.paiements ? null : h("button", { class: "lien", type: "button", "aria-label": tr("Corriger le paiement du {date}", { date: formatDate(p.date) }), onclick: () => corrigerPaiement(p) }, tr("Corriger")),
                  !droit.paiements ? null : h("button", { class: "lien danger-texte", type: "button", "aria-label": tr("Retirer le paiement du {date}", { date: formatDate(p.date) }), onclick: async () => (await importerGestesFiche()).retirerPaiement(p, { devise: r.devise, apres: rafraichir }) }, tr("Retirer"))
                )
              )
            ),
          retires.map(ligneRetiree)
        )
      )
    : h("p", { class: "vide-court" }, tr("Aucun paiement enregistré."));

  // Un petit reste qui ne viendra jamais (frais Wise, écart de change) : on le solde en un geste, et le dossier sort de « À encaisser ».
  // Il s'enregistre comme un paiement de type « écart », sans moyen de paiement, pour que le reste tombe à zéro et que la trace demeure.
  // Seulement pour un petit reste (5 % du total au plus) : un solde ZTP encore attendu après l'acompte n'est pas un écart. Un reste plus gros
  // qui ne viendra pas se solde quand même : « Corriger » un paiement permet de lui donner le type « Écart soldé ».
  const ecartBrut = !d.annule ? ecartASolder({ total: r.total, recu: r.recu }) : null;
  const ecart = ecartBrut && ecartBrut.petit ? ecartBrut : null;
  const solderEcart = ecart && droit.paiements
    ? h("div", { class: "actions gauche solder-ecart" }, h("button", { class: "secondaire", type: "button", onclick: async () => {
        const phrase = tr("Solder l'écart de {montant} ? Il s'enregistre comme « écart soldé » (frais Wise, change) : le dossier est soldé et sort de « À encaisser ». Retirez cette ligne si l'argent arrive finalement.", { montant: fm(ecart.montant) });
        if (!(await confirmer(phrase, tr("Solder l'écart")))) return;
        try {
          await inserer("paiements", { dossier_id: d.id, date: jourLocal(), montant: ecart.montant, type: "ecart", moyen: "", origine_montant: null, origine_devise: "", note: tr("Frais ou écart de change") });
          toast(tr("Écart soldé."));
          rafraichir();
        } catch (err) {
          toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
        }
      } }, tr("Solder l'écart ({montant})", { montant: fm(ecart.montant) })), h("p", { class: "aide" }, tr("Pour un petit reste qui ne sera pas payé : frais Wise, écart de change.")))
    : null;

  // « Envoyer » sur tous les appareils : PDF prêt, conversation WhatsApp ou e-mail ouverts avec le message (« Imprimer » reste dans la fenêtre d'envoi).
  // Une facture envoyée fige son montant reçu, comme dans l'éditeur.
  // Modifié depuis l'envoi : c'est un renvoi, et le montant reçu imprimé peut d'abord se mettre à jour d'après les paiements.
  const envoyerDoc = async (doc) => {
    const renvoi = etatEnvoi(doc).modifie;
    const ecart = renvoi ? ecartRecu(doc, paiements) : null;
    // Le nouveau montant reçu part dans le PDF et ne s'enregistre qu'avec l'envoi : fermer la fenêtre sans envoyer ne change rien.
    let recu = null;
    if (ecart && (await confirmer(tr("La facture envoyée indique {imprime} reçus. Les paiements enregistrés font {paiements}. Mettre {paiements} sur la facture renvoyée ?", { imprime: fm(ecart.imprime, doc.contenu.devise), paiements: fm(ecart.paiements, doc.contenu.devise) }), tr("Mettre à jour le montant reçu")))) {
      recu = ecart.paiements;
      doc = { ...doc, contenu: { ...doc.contenu, montant_recu: recu } };
    }
    envoyerDocument(doc, {
      renvoi,
      marquerEnvoye: async () => {
        await noterEnvoi(doc, recu);
        rafraichir();
      },
    });
  };
  // Un document en une ligne de liste, comme la maquette : son nom et son numéro, émis, envoyé ou à renvoyer, le total, puis ses gestes.
  const ligneDoc = (doc, libelle) => {
    const t = totaux(doc.contenu, doc.type === "facture" && doc.contenu.montant_recu != null ? doc.contenu.montant_recu : 0);
    const numero = (doc.contenu && doc.contenu.numero) || "";
    return h(
      "li",
      null,
      icone("doc", 18),
      h(
        "span",
        { class: "f-doc-t" },
        h("a", { class: "lien-doc", href: `#/doc/${doc.id}` }, h("strong", null, tr(libelle), numero ? h("span", { class: "num" }, " ", numero) : null)),
        // Modifié depuis l'envoi : le client a encore l'ancienne version (« Renvoyer » dans l'éditeur). Facture locale en retard sur la facture.
        h("small", null, tr("Émis le"), " ", formatDate(doc.date_emission), " · ", etatEnvoi(doc).modifie ? h("span", { class: "attention" }, tr("modifié depuis l'envoi")) : doc.envoye_le ? [tr("Envoyé le"), " ", formatDate(doc.envoye_le)] : h("span", { class: "attention" }, tr("pas encore envoyé")), doc.type === "facture_locale" && localeEnRetard(doc, facture) ? h("span", { class: "attention" }, ", ", tr("facture modifiée depuis")) : null, " · ", h("span", { class: "num" }, fm(t.net, doc.contenu.devise)))
      ),
      h("span", { class: "f-doc-a" }, h("a", { class: "bouton secondaire petit", href: `#/doc/${doc.id}` }, tr("Ouvrir")), h("button", { class: "secondaire petit", type: "button", onclick: () => envoyerDoc(doc) }, doc.type === "facture_locale" ? "PDF" : tr("Envoyer")), peut("documents.supprimer") ? h("button", { class: "secondaire petit danger-texte", type: "button", onclick: () => supprimerDocument(doc, rafraichir) }, tr("Supprimer")) : null)
    );
  };

  const notes = h("textarea", {
    id: "notes",
    readonly: !droit.dossiers,
    rows: 3,
    value: d.notes || "",
    onblur: async (e) => {
      if (e.target.value !== (d.notes || "")) {
        await modifier("dossiers", d.id, { notes: e.target.value });
        toast(tr("Notes enregistrées."));
      }
    },
  });
  notes.value = d.notes || "";
  // Champs de l'agence (migration 187) : leur lecture, avant les notes internes, seulement si l'organisation en a.
  ficheChampsPropres("dossier", d, { ancre: notes });

  // ---- Résumé : l'essentiel du dossier d'un coup d'œil ------------------------------------------------------------
  // Chaque chiffre vient de resumeDossier (total, reçu, reste, sur place) ou de commissionsARecevoir (commissions) : rien n'est recalculé ici.
  const rsDossier = etat.db.reservations.filter((x) => x.dossier_id === d.id);
  const nets = droit.finances && peut("partenaires.nets");
  const aEnvoyer = droit.docs && !taxi ? [devis, facture].find((x) => x && !x.envoye_le) : null;
  // Une facture partie puis changée (un service annulé, un prix corrigé) : à renvoyer, c'est de nouveau l'étape suivante (D5).
  const aRenvoyer = droit.docs && !taxi ? factureARenvoyer(r.documents, etatEnvoi) : null;
  const tel = numeroDe(client.telephone);
  const aller = (id, apres) => (e) => {
    e.preventDefault();
    const cible = document.getElementById(id);
    if (!cible) return;
    // Le champ visé peut se trouver dans une section que la personne a repliée : on ouvre la section avant d'y aller.
    ouvrirSection(cible);
    cible.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (apres) apres();
  };
  const ligne = (libelle, valeur, classe) => h("div", { class: ["resume-ligne", classe].filter(Boolean).join(" ") }, h("dt", null, libelle), h("dd", null, valeur));
  const etats = etatsServices(rsDossier);
  // Le prix sur place se lit sur la facture (sinon le devis), comme r.surPlace ; ses services annulés n'y comptent plus.
  const sp = surPlaceApresAcompte(r, { annule: surPlaceAnnule(((facture || devis) || {}).contenu, rsDossier) });
  const effectif = personnesDossier(rsDossier);
  const commission = nets ? commissionDossier(rsDossier, netReservation) : null;
  const plage = datesResume(d, rsDossier);
  const dates = plage ? (plage.fin !== plage.debut ? tr("Du {debut} au {fin}", { debut: formatDate(plage.debut), fin: formatDate(plage.fin) }) : tr("Le {date}", { date: formatDate(plage.debut) })) : tr("Dates à fixer");
  const effectifTexte = effectif ? (effectif.min === effectif.max ? pluriel(effectif.max, N_("{n} personne"), N_("{n} personnes")) : tr("de {min} à {max} personnes", effectif)) : null;
  const acompteRecu = acompte > 0 ? r.recu >= acompte : r.recu > 0;
  const suivante = actionSuivante({ annule: !!d.annule, statut: r.statut, aEnvoyer, aRenvoyer, avecDevis, devisEnvoye: !!(devis && devis.envoye_le), accepte: !!d.accepte_le, facture: !!facture, acompteRecu, reservations: rsDossier, vouchers, reste: r.reste, excursions, taxi, droit, aujourdhui: jourLocal() });
  // Devis sans réponse : « Sans suite » à côté de l'étape suivante. Une fois classé, le résumé dit depuis quand et pourquoi, et propose de rouvrir.
  const sansSuiteOk = droit.dossiers && sansSuiteDisponible(d, baseDistante());
  const boutonSansSuite = sansSuiteOk && peutClasser({ annule: !!d.annule, statut: r.statut }) && devis && devis.envoye_le ? h("button", { class: "secondaire", type: "button", onclick: () => ouvrirSansSuite(d, rafraichir) }, tr("Classer sans suite")) : null;
  const blocSansSuite =
    r.statut === "sans_suite"
      ? h(
          "div",
          { class: "resume-action resume-sans-suite" },
          h("p", { class: "resume-libelle" }, statutRenomme("dossier", "sans_suite") || tr("Sans suite")),
          h("p", { class: "resume-valeur" }, d.sans_suite_motif ? tr("Classé sans suite le {date} : {motif}", { date: formatDate(d.sans_suite_le), motif: tr(d.sans_suite_motif) }) : tr("Classé sans suite le {date}", { date: formatDate(d.sans_suite_le) })),
          sansSuiteOk ? h("button", { class: "principal", type: "button", onclick: () => rouvrirDevis(d, rafraichir) }, tr("Rouvrir le devis")) : null
        )
      : null;
  // Solde : une fois le carnet de voyage envoyé, le solde est dû ce jour-là (les conditions disent « à la réception du carnet »).
  const carnetOk = droit.dossiers && !excursions && carnetDisponible(d, baseDistanteCarnet());
  const boutonCarnet = carnetOk && !d.carnet_envoye_le && peutNoter({ annule: !!d.annule, statut: r.statut, total: r.total, reste: r.reste }) ? h("button", { class: "secondaire", type: "button", onclick: () => ouvrirCarnet(d, rafraichir) }, tr("Carnet envoyé")) : null;
  const ligneCarnet = carnetOk && d.carnet_envoye_le && !d.annule ? h("div", { class: "resume-sous-action resume-carnet" }, h("p", { class: "resume-detail" }, tr("Carnet envoyé le {date}", { date: formatDate(d.carnet_envoye_le) })), h("button", { class: "lien", type: "button", onclick: () => ouvrirCarnet(d, rafraichir) }, tr("Modifier"))) : null;
  // Le geste de l'étape suivante : un libellé complet (title), un libellé court dans le pied du téléphone et un libellé de bouton dans le rail.
  // Le pied du téléphone dit lequel, comme la maquette : « Voucher Koh Rok, lun. 7 » (le titre sans ce qui suit la virgule ni le moyen de transport).
  const titreCourt = (s) => String(s || "").split(",")[0].replace(/ by (speedboat|ferry|longtail|boat)$/i, "").replace(/^[^:]{1,24}: /, "").trim();
  const voucherPied = (r) => {
    // Le jour en court (« lun. 7 »), même aujourd'hui : le pied du téléphone ne coupe plus le bouton (revue du 07.12.2026).
    const jour = r.date_service ? new Intl.DateTimeFormat(langueActive(), { weekday: "short", day: "numeric", ...(r.date_service.slice(0, 7) === aujourdhui().slice(0, 7) ? {} : { month: "short" }), timeZone: "UTC" }).format(new Date(`${r.date_service}T00:00:00Z`)) : "";
    return [taxi ? tr("Confirmation {libelle}", { libelle: titreCourt(r.libelle) }) : tr("Voucher {libelle}", { libelle: titreCourt(r.libelle) }), jour].filter(Boolean).join(", ");
  };
  const gesteSuivant = (() => {
    if (!suivante) return null;
    switch (suivante.cle) {
      case "envoyer":
        return { long: suivante.type === "devis" ? tr("Envoyer le devis") : tr("Envoyer la facture"), court: suivante.type === "devis" ? tr("Envoyer le devis") : excursions ? tr("Envoyer") : tr("Envoyer la facture"), faire: () => envoyerDoc(aEnvoyer) };
      case "renvoyer":
        return { long: tr("Renvoyer la facture mise à jour"), court: tr("Renvoyer la facture"), faire: () => envoyerDoc(aRenvoyer) };
      case "accepter":
        return { long: tr("Le client a accepté"), court: tr("Devis accepté"), faire: () => accepter() };
      case "voucher":
        return { long: suivante.voucher.envoi && suivante.voucher.envoi.modifie ? tr("Renvoyer le voucher modifié : {libelle}", { libelle: suivante.voucher.reservation.libelle }) : taxi ? tr("Envoyer la confirmation de réservation : {libelle}", { libelle: suivante.voucher.reservation.libelle }) : tr("Envoyer le voucher : {libelle}", { libelle: suivante.voucher.reservation.libelle }), court: voucherPied(suivante.voucher.reservation), rail: suivante.voucher.envoi && suivante.voucher.envoi.modifie ? tr("Renvoyer le voucher") : taxi ? tr("Envoyer la confirmation") : tr("Envoyer le voucher"), infobulle: (({ date_service: j }) => (j ? (taxi ? tr("Envoyer la confirmation du {date}", { date: formatJourMois(j) }) : tr("Envoyer le voucher du {date}", { date: formatJourMois(j) })) : null))(suivante.voucher.reservation), faire: () => envoyerVoucher(suivante.voucher) };
      case "facture":
        return { long: tr("Créer la facture"), court: tr("Créer la facture"), faire: creerFacture };
      default:
        return { long: tr("Enregistrer un paiement"), court: tr("Noter un paiement"), faire: () => ouvrirPaiement() };
    }
  })();
  // ---- Argent : la carte de la maquette (refonte fidèle, 07.12.2026) --------------------------------------------------------------------
  // Ce qui reste à payer (ou à rembourser) d'abord, puis ce qui est reçu sur le total, ce qui se paie sur place, la marge et la commission
  // pour qui voit les nets. Au téléphone le reste est déjà dans le pied collé : la carte ne le redit pas (`sansReste`).
  // Sans « finances.voir », aucune carte d'argent ; sans « partenaires.nets », ni marge ni commission.
  const aRendre = Number(d.a_rembourser) || 0;
  const ferme = !!d.annule || r.statut === "sans_suite";
  const rendu = -paiements.filter((p) => Number(p.montant) < 0).reduce((s, p) => s + Number(p.montant), 0);
  const ligneEcheance = !excursions && !taxi && echeance && r.recu < acompte && !ferme ? ligne(tr("Acompte attendu avant le"), formatDate(echeance), echeance < ajd ? "resume-retard" : null) : null;
  // Agence, acompte reçu, solde encore dû : l'échéance du solde (et le retard), lue à la demande (messages-dossier.mjs, déjà chargé pour la relance).
  // `forme` : « ligne » pour la carte d'argent, « texte » pour la prochaine étape du rail.
  const echeanceSolde = (forme) => {
    if (excursions || taxi || ferme || !(r.reste > 0) || !(r.recu > 0) || r.recu < acompte) return null;
    const n = forme === "ligne" ? h("div", { class: "resume-ligne resume-sec", hidden: true }, h("dt", null, tr("Échéance du solde")), h("dd", null)) : h("span", { hidden: true });
    import("./messages-dossier.mjs").then((m) => {
      const x = m.soldeEnRetard({ resume: r, reglages: reglages(), aujourdhui: aujourdhui() });
      if (!x.echeance) return;
      const date = x.enRetard ? tr("{date}, en retard", { date: formatDate(x.echeance) }) : formatDate(x.echeance);
      if (forme === "ligne") (n.lastChild.textContent = date), n.classList.toggle("resume-retard", !!x.enRetard);
      else n.textContent = `${tr("Échéance du solde")} ${date}`;
      n.hidden = false;
    }).catch(() => {});
    return n;
  };
  const carteArgent = ({ sansReste = false } = {}) => {
    if (!droit.finances) return null;
    if (taxi) {
      const l = [ligne(tr("Prix de la course"), fm(r.surPlace), "resume-reste seul"), ligne(tr("Règlement"), tr("Payé au chauffeur"))];
      // L'état de la commission, comme la maquette : après la course, à recevoir, reçue en partie, reçue.
      // Une seule règle, celle de taxi-calc.mjs : voir etatCommissionCourses (dossier-resume-calc.mjs).
      const codeCom = commission ? etatCommissionCourses(rsDossier.filter((x) => x.statut !== "annule" && x.paye_sur_place).map((x) => netReservation(x) || {}), { prevue: commission.prevue, sansCommission: commission.sansCommission, passe: !!plage && plage.fin < jourLocal() }) : null;
      const etatCom = codeCom ? tr({ recue: N_("Reçue"), partie: N_("Reçue en partie"), a_recevoir: N_("À recevoir"), apres: N_("Après la course") }[codeCom]) : null;
      if (commission) l.push(ligne(tr("Commission"), commission.prevue ? fe(commission.prevue) : commission.sansCommission || commission.recue ? tr("Montant à saisir") : tr("Sans commission"), "resume-marge"), etatCom ? ligne(tr("État de la commission"), etatCom, "resume-marge suite") : null, commission.recue ? ligne(tr("Commission reçue"), fe(commission.recue), "resume-sec") : null, commission.reste > 0 && commission.recue ? ligne(tr("Reste à recevoir"), fe(commission.reste), "resume-sec") : null);
      return h("div", { class: "f-argent" }, h("dl", null, l), phrasePaiementChauffeur(regl) ? h("p", { class: "resume-detail" }, phrasePaiementChauffeur(regl)) : null);
    }
    const l = [];
    // « Tout sur place » : rien à encaisser chez nous, ni reste ni couleur d'alerte ; le montant qui se paie sur place vient en tête.
    if (r.statut === "sur_place" && !r.recu) l.push(ligne(tr("À payer sur place"), fm(sp.reste || r.surPlace), "resume-reste seul"));
    else if (r.statut === "sur_place") l.push(ligne(tr("Reste à payer"), tr("Rien chez nous"), "resume-reste resume-solde"), ligne(tr("Reçu"), fm(r.recu), "resume-recu"), sp.reste > 0 ? ligne(tr("À payer sur place"), fm(sp.reste), "resume-sec") : null);
    else {
      if (aRendre > 0) l.push(ligne(tr("À rembourser"), fm(aRendre), "resume-reste resume-rembourser"));
      else if (r.reste > 0 && !ferme) { if (!sansReste) l.push(ligne(tr("Reste à payer"), fm(r.reste), "resume-reste")); }
      else if (!ferme && r.total > 0) l.push(ligne(statutRenomme("dossier", "solde") || tr("Soldé"), fm(r.recu), "resume-reste resume-solde"));
      else if (ferme && rendu > 0) l.push(ligne(tr("Remboursé"), fm(rendu), "resume-reste resume-solde"));
      else if (ferme) l.push(ligne(tr("Argent"), r.recu > 0 ? tr("Rien à rendre") : tr("Rien à encaisser"), "resume-reste resume-solde"));
      // Ce qui est reçu sur le total (une seule ligne) ; tout reçu, le montant est déjà sur la ligne du haut.
      // Plus reçu que le total (après une annulation) : « 6'100 sur 2'500 » se lirait mal, le reçu et le total vont sur deux lignes.
      if (r.total > 0 && r.recu > r.total) l.push(ligne(tr("Reçu"), fm(r.recu), "resume-recu"), ligne(tr("Total"), fm(r.total), "resume-sec"));
      else if (r.total > 0 && !(r.recu === r.total && !ferme && aRendre <= 0) && (r.recu > 0 || (!ferme && (sansReste || r.reste !== r.total)))) l.push(ligne(r.recu ? tr("Reçu") : tr("Total"), r.recu ? h("span", null, fm(r.recu), h("span", { class: "f-sur" }, " ", tr("sur {total}", { total: formatNombre(r.total) }))) : fm(r.total), "resume-recu"));
      if (acompte > 0 && r.recu < acompte && !ferme && !excursions) l.push(ligne(tr("Acompte ({acompte_pct}%)", { acompte_pct: r.pct ?? regl.conditions.acompte_pct }), fm(acompte), "resume-sec"));
      if (ligneEcheance) l.push(ligneEcheance);
      const solde = echeanceSolde("ligne");
      if (solde) l.push(solde);
      // Le reste réel sur place : l'acompte déjà imputé par la base à ces services (parts du résumé) n'est plus à payer au départ.
      if (sp.reste > 0 || sp.verse > 0) l.push(ligne(tr("À payer sur place"), sp.verse > 0 ? [fm(sp.reste), h("span", { class: "resume-sous-valeur" }, tr("acompte de {montant} déjà déduit", { montant: fm(sp.verse) }))] : fm(sp.reste), "resume-sec"));
      // Solde dû dès l'envoi du carnet (seulement quand il reste quelque chose à régler).
      if (d.carnet_envoye_le && r.reste > 0 && !d.annule && r.statut !== "sur_place") l.push(ligne(tr("Solde dû dès le"), formatDate(d.carnet_envoye_le), "resume-sec"));
    }
    // Marge et commission : seulement avec le droit « nets » (marge et commission sont calculées à null sans lui).
    if (!d.annule) {
      const m = marge && marge.avecNet ? marge : null;
      if (m && commission && commission.prevue) l.push(ligne(tr("Marge et commission"), `${fm(m.marge)} + ${formatNombre(commission.prevue)}`, "resume-marge"));
      else if (m) l.push(ligne(tr("Marge"), `${fm(m.marge)} · ${m.pct} %${m.sansNet ? ", " + pluriel(m.sansNet, N_("ligne sans net connu"), N_("lignes sans net connu")) : ""}`, "resume-marge"));
      else if (commission && commission.prevue) l.push(ligne(commission.reste <= 0 && commission.recue >= commission.prevue ? tr("Commission reçue") : tr("Commission prévue"), fe(commission.prevue), "resume-marge"));
      // Reçue en partie, ou avec un écart : la ligne de ce qui est reçu (le détail est dans Paiements).
      if (commission && (commission.ecart || (commission.recue && (commission.reste > 0 || (m && commission.prevue))))) l.push(ligne(tr("Commission reçue"), commission.reste > 0 ? tr("{recue}, reste {reste}", { recue: fe(commission.recue), reste: formatNombre(commission.reste) }) : fe(commission.recue), "resume-marge suite"));
    }
    const details = [
      // De l'argent reçu sans facture : à régulariser, sinon rien ne le rattache à un document.
      payeSansFacture({ recu: r.recu, documents: r.documents, annule: !!d.annule }) ? h("p", { class: "resume-detail" }, tr("Payé sans facture : créez la facture de ce dossier.")) : null,
    ].filter(Boolean);
    if (!l.length && !details.length) return null;
    return h("div", { class: "f-argent" }, l.length ? h("dl", null, l) : null, details);
  };

  // « À rembourser » : le formulaire de remboursement déjà rempli, ou « Garder le reste » (frais, acompte retenu) qui ferme l'alerte avec un motif.
  const actionsRemboursement = droit.paiements && aRendre > 0 ? {
    rembourser: () => { sensP.value = "rembourse"; majSens(); ouvrirPaiement(); },
    garder: async () => (await importerGestesFiche()).garderLeReste(d, aRendre, { devise: r.devise, apres: rafraichir }),
  } : null;
  const decision = gardeDe(d.id);
  const gardeMontant = decision ? Number(decision.montant) || 0 : 0;
  const resteGardeBloc = gardeMontant > 0
    ? h("p", { class: "reste-garde", role: "status" }, tr("Gardé sur ce dossier : {montant} ({motif}).", { montant: fm(gardeMontant), motif: decision.motif || tr("sans motif") }), droit.paiements ? h("button", { class: "lien", type: "button", onclick: async () => (await importerGestesFiche()).rouvrirReste(d, { apres: rafraichir }) }, tr("Revenir sur cette décision")) : null)
    : null;
  // ---- Annuler, rétablir, supprimer (D3, D4, D8) ----------------------------------------------------------------------------------------------------
  // Annuler passe par SA fenêtre (annuler-services.mjs, chargée à la demande) ; supprimer reste possible mais derrière une confirmation qui dit tout ce qui disparaît.
  // Un dossier dont la facture est partie propose « Annuler » d'abord : l'annulation garde la facture, les paiements et l'historique, la suppression les efface de partout.
  const facturesParties = r.documents.filter((x) => x.type !== "devis" && x.envoye_le);
  const annulationsDuDossier = annulationsDe(d.id);
  // « Défaire » seulement tant que rien n'est parti : pas prévenu, et aucun paiement entré, corrigé ou retiré depuis (la base refuserait de toute façon, autant ne pas l'offrir).
  const argentBouge = (a) => r.paiements.some((p) => String(p.created_at || "") > a.fait_le || String(p.updated_at || "") > a.fait_le) || paiementsRetiresDe(d.id).some((p) => String(p.retire_le || "") > a.fait_le);
  const derniereAnnulation = annulationsDuDossier.filter((a) => !a.defait_le && !a.prevenu_le).pop() || null;
  const defaisable = derniereAnnulation && !argentBouge(derniereAnnulation) ? derniereAnnulation : null;
  const derniereAnnulee = annulationsDuDossier.filter((a) => !a.defait_le).pop() || null;
  const fenetre = (nom, options = {}) => async () => (await import("./annuler-services.mjs"))[nom]({ dossierId: d.id, apres: rafraichir, ...options });
  const supprimerDossier = async () => {
    // La base garde le dossier 90 jours dans la corbeille (Réglages, onglet Sauvegarde) : le message le dit (17.11.2026).
    const factures = r.documents.filter((x) => x.type !== "devis").length;
    const argent = r.recu || factures ? " " + tr("Ce dossier porte {montant} encaissés et {factures}.", { montant: fm(r.recu), factures: pluriel(factures, N_("{n} facture"), N_("{n} factures")) }) : "";
    const parties = facturesParties.length ? " " + (facturesParties.length === 1 ? tr("Une facture déjà envoyée au client ({liste}) disparaîtra aussi, avec les pièces comptables du dossier.", { liste: facturesParties.map((x) => (x.contenu && x.contenu.numero) || `${tr("Facture")} ${d.ref}`).join(", ") }) : tr("Les {n} factures déjà envoyées au client ({liste}) disparaîtront aussi, avec les pièces comptables du dossier.", { n: facturesParties.length, liste: facturesParties.map((x) => (x.contenu && x.contenu.numero) || `${tr("Facture")} ${d.ref}`).join(", ") })) : "";
    const { jours, reste } = await (await import("./fiduciaire-supprime.mjs")).annonceSuppression(d.id).catch(() => ({ jours: 90, reste: "" }));
    const fiduciaire = reste ? " " + reste : "";
    const d8 = facturesParties.length ? tr("Une facture est déjà partie chez le client. Annulez le dossier plutôt que de le supprimer : l'annulation garde la facture, les paiements et l'historique. Supprimer les efface de partout, pièces comptables comprises.") + " " : "";
    if (await confirmer(d8 + (etat.store.mode === "supabase" ? tr("Supprimer ce dossier avec ses documents, ses paiements et ses réservations ? Il reste {jours} jours dans la corbeille (Réglages, onglet Sauvegarde) et peut être restauré pendant ce temps. Ensuite, tout disparaît pour de bon, paiements, factures et fichiers joints compris.", { jours }) + argent + parties + fiduciaire : tr("Supprimer ce dossier avec ses documents et ses paiements ? En démonstration, il ne peut pas être restauré.") + parties), facturesParties.length ? tr("Supprimer quand même") : tr("Supprimer le dossier"), true)) {
      // La base refuse quand un net du dossier est rapproché d'une ligne de banque (migration 236, relecture R404-10) : le refus se
      // dit dans la langue de l'écran, le dossier reste ouvert.
      try {
        await supprimer("dossiers", d.id);
      } catch (err) {
        return toast(tr("Suppression impossible : {message}", { message: messageRefus(err) }), true);
      }
      // Le ménage de la corbeille vient peut-être de mettre en file les fichiers d'anciens dossiers : l'administration générale les efface aussitôt.
      if (estSuperAdmin() && etat.store.viderFichiers) etat.store.viderFichiers().catch(() => {});
      // Depuis le panneau, on reste sur la liste telle qu'elle est (« Par date », filtre).
      composer ? rafraichir() : naviguer("#/dossiers");
      (await import("./annuler-suppression.mjs")).dossierSupprime(d.id);
    }
  };
  // D19 (lot Listes, branché à l'assemblage) : le client sans numéro prévenu par l'hôtel. La note n'est pas un envoi : le voucher reste à envoyer.
  // Calcul et feuille chargés à la demande : la place est posée tout de suite, la pastille y arrive.
  const pastilleHotel = (x) => {
    if (!(x.reservation.details && x.reservation.details.prevenu_hotel)) return null;
    const zone = h("span", { hidden: true });
    // Modules déjà chargés à la demande ailleurs (voucher-envoi-blocage, listes-css) : aucun découpage de plus au regroupement.
    Promise.all([import("./voucher-envoi-blocage.mjs"), import("./listes-css.mjs")]).then(([v, css]) => {
      const p = v.pastillePrevenu(x.reservation, { modifie: !!(x.envoi && x.envoi.modifie) });
      if (!p) return;
      css.chargerListesCss();
      zone.hidden = false;
      zone.append(p);
    }).catch(() => {});
    return zone;
  };
  // D6 (lot Listes, branché à l'assemblage) : le bouton WhatsApp propose les modèles du dossier (report, annulation, rappel, avis, relance du solde) au lieu
  // d'ouvrir une conversation vide. Il paraît aussi sans numéro : la fenêtre propose alors de copier le message. Chargé à la demande.
  const ecrireWhatsApp = () => import("./messages.mjs").then((m) => m.ouvrirModelesWhatsApp({ dossierId: d.id }));
  // D21 : « Relancer le solde » quand l'Agence attend un solde dont l'échéance est passée, pour qui voit les montants.
  // Le calcul du retard se charge à la demande : le bouton prend sa place dans l'en-tête quand il est connu.
  const relancerSolde = droit.finances && !excursions && !taxi && r.reste > 0 ? h("span", { class: "fiche-relance", hidden: true }) : null;
  if (relancerSolde)
    import("./messages-dossier.mjs").then((m) => {
      if (!m.soldeEnRetard({ resume: r, reglages: reglages(), aujourdhui: aujourdhui() }).enRetard) return;
      relancerSolde.hidden = false;
      relancerSolde.append(h("button", { class: "secondaire", type: "button", onclick: () => m.ouvrirRelanceSolde({ dossierId: d.id }) }, tr("Relancer le solde")));
    }).catch(() => {});
  // « Dire ce qui change » : la feuille de la Coque (window.G_DIRE, dire.mjs) quand elle existe, avec ce dossier relié ; sinon l'Assistant d'aujourd'hui, ouvert sur ce dossier.
  // Seulement quand l'Assistant peut lire le texte (agentVisible de la coque) : sans lui, la feuille n'a pas de champ (relecture de l'assemblage).
  const boutonDire = droit.dossiers && agentActif(reglages()) && peut("partenaires.lire")
    ? h("button", { class: "secondaire fiche-dire", type: "button", onclick: () => (window.G_DIRE && typeof window.G_DIRE.ouvrir === "function" ? window.G_DIRE.ouvrir({ dossierId: d.id }) : naviguer(`#/agent/nouvelle?dossier=${encodeURIComponent(d.id)}`)) }, icone("assistant", 16), tr("Dire ce qui change"))
    : null;
  // Historique du dossier : ce que les données disent déjà, daté (création, documents émis et envoyés, acceptation, paiements, retraits,
  // annulations, vouchers envoyés, carnet, sans suite). Le journal complet reste dans « Journal » pour qui y a accès. Sans le droit de voir
  // l'argent, aucun montant ni paiement.
  const historiqueDossier = () => {
    const ev = [];
    // Un horodatage (création, retrait, annulation, envoi) devient le jour de l'organisation ; une date seule reste telle quelle.
    const jour = (v) => (String(v).length > 10 ? jourLocal(new Date(v)) : String(v));
    const ajout = (quand, texte) => quand && ev.push([jour(quand), texte]);
    ajout(d.created_at, [tr("Dossier créé"), responsable]);
    const NOMS_DOC = { devis: [N_("Devis émis"), N_("Devis envoyé au client")], facture: [N_("Facture émise"), N_("Facture envoyée au client")], facture_locale: [N_("Facture locale émise"), N_("Facture locale envoyée")] };
    if (droit.finances || excursions)
      for (const doc of r.documents) {
        const [emis, envoye] = NOMS_DOC[doc.type] || NOMS_DOC.facture;
        const numero = (doc.contenu && doc.contenu.numero) || "";
        ajout(doc.date_emission, [tr(emis), numero].filter(Boolean).join(" "));
        ajout(doc.envoye_le, [tr(envoye), numero].filter(Boolean).join(" "));
      }
    if (avecDevis) ajout(d.accepte_le, tr("Devis accepté"));
    if (droit.finances) {
      for (const p of paiements) ajout(p.date, Number(p.montant) < 0 ? tr("Remboursement de {montant}", { montant: fm(-Number(p.montant)) }) : tr("Paiement reçu : {montant}", { montant: fm(p.montant) }));
      for (const p of retires) ajout(p.retire_le, tr("Paiement du {date} retiré : {motif}", { date: formatDate(p.date), motif: p.motif }));
    }
    for (const a of annulationsDuDossier) {
      ajout(a.fait_le, tr("Annulation : {motif}", { motif: a.motif || tr("sans motif") }));
      ajout(a.defait_le, tr("Annulation défaite"));
    }
    for (const x of vouchers) if (x.envoi && x.envoi.le) ajout(x.envoi.le, tr("Voucher envoyé : {libelle}", { libelle: x.reservation.libelle }));
    ajout(d.carnet_envoye_le, tr("Carnet envoyé"));
    ajout(d.sans_suite_le, tr("Classé sans suite"));
    ev.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    return h("div", { class: "f-bloc" }, h("h3", null, tr("Ce qui s'est passé")), ev.length ? h("ol", { class: "f-histo" }, ev.map(([quand, texte]) => h("li", null, h("time", { class: "num", datetime: quand.slice(0, 10) }, formatDate(quand.slice(0, 10))), h("span", null, texte)))) : h("p", { class: "vide-court" }, tr("Rien de noté sur ce dossier pour l'instant.")));
  };
  const alertesTaxi = droit.finances && taxi ? alertesPaiementsDossier(d, r, null) : null;

  // ==== La fiche de la maquette (refonte fidèle, 07.12.2026) ============================================================================
  // Téléphone : barre propre en haut (« ‹ Aujourd'hui », précédent, suivant, « … »), nom vers la fiche client, Appeler et WhatsApp côte à côte,
  // « Dire ce qui change », la carte d'argent, la note, les sections repliables, puis le pied collé (état de l'argent et action suivante).
  // Bureau : la même barre en ligne, la tête avec ses gestes à droite, les onglets à gauche et le rail à droite (argent, étape, client).
  // Un seul DOM pour les deux : les groupes sont des sections au téléphone et des onglets au bureau (fiche.css).

  // D'où vient la fiche : la liste qui l'a ouverte (fiche-origine.mjs), sinon « À encaisser » (retour daté), sinon Dossiers. Les flèches ne
  // paraissent que dans la liste d'origine.
  // Dans le panneau de la liste, ni retour ni flèches : l'entrée d'historique est celle de la liste, on n'y écrit rien.
  const origineListe = composer ? null : origineDeLEntree(d.id);
  const autour = voisins(origineListe, d.id);
  // Ouverte depuis la Comptabilité (« ?retour=compta ») : le retour y ramène, à l'adresse gardée par cet écran (le lien que la coque ajoute est masqué).
  const depuisCompta = /[?&]retour=compta(&|$)/.test(location.hash);
  const adresseCompta = () => {
    try {
      return sessionStorage.getItem(CLE_ADRESSE_COMPTA) || "#/comptabilite";
    } catch {
      return "#/comptabilite";
    }
  };
  const origine = depuisCompta ? { libelle: N_("Argent"), href: adresseCompta() } : autour ? origineListe : retourVersEncaisser(d.id) ? { libelle: N_("À encaisser"), href: "#/encaisser" } : { libelle: taxi ? N_("Courses") : N_("Dossiers"), href: "#/dossiers" };
  const libelleOrigine = tr(origine.libelle);
  const retour = h("a", { class: "f-retour", href: origine.href, onclick: (e) => (e.preventDefault(), revenirA(origine.href)) }, icone("chevron-gauche", 20), h("span", null, libelleOrigine));
  // Les flèches remplacent l'entrée d'historique : la provenance passe à la fiche suivante.
  const allerAuVoisin = (id) => ((origineHeritee = origineListe), location.replace(`#/dossier/${id}`));
  const fleche = (id, libelle, nom) => h("button", { class: "f-ico f-fleche", type: "button", "aria-label": libelle, title: libelle, disabled: !id, onclick: () => id && allerAuVoisin(id) }, icone(nom, 20));
  const navigation = autour ? h("span", { class: "f-nav" }, fleche(autour.precedent, tr("Dossier précédent"), "chevron-gauche"), h("span", { class: "f-rang num", role: "status" }, tr("{rang} / {total}", autour)), fleche(autour.suivant, tr("Dossier suivant"), "chevron-droite")) : null;

  // « … » : ce que la maquette range dans le menu de la fiche (modifier, proposer, dupliquer, relancer, sans suite, carnet, annuler, rétablir,
  // supprimer). Construit à l'ouverture : la relance du solde dépend d'un calcul chargé à la demande.
  const entreesMenuFiche = async () => {
    const l = [];
    if (droit.dossiers) l.push({ libelle: taxi ? tr("Modifier la course") : tr("Modifier le dossier"), faire: modifierDossier });
    const proposer = boutonProposerExcursion({ dossier: d, classe: "f-menu-item" });
    if (proposer) l.push({ noeud: proposer });
    if (droit.dossiers && droit.docs && !excursions) l.push({ libelle: tr("Dupliquer"), faire: dupliquer });
    if (relancerSolde) {
      const m = await import("./messages-dossier.mjs").catch(() => null);
      if (m && m.soldeEnRetard({ resume: r, reglages: reglages(), aujourdhui: aujourdhui() }).enRetard) l.push({ libelle: tr("Relancer le solde"), faire: () => m.ouvrirRelanceSolde({ dossierId: d.id }) });
    }
    if (boutonSansSuite) l.push({ libelle: tr("Classer sans suite"), faire: () => ouvrirSansSuite(d, rafraichir) });
    if (boutonCarnet) l.push({ libelle: tr("Carnet envoyé"), faire: () => ouvrirCarnet(d, rafraichir) });
    // Dossier classé sans suite, carnet déjà noté : leurs gestes sont dans le rail du bureau ; au téléphone (rail caché), ils passent par ce menu.
    if (blocSansSuite && sansSuiteOk) l.push({ libelle: tr("Rouvrir le devis"), faire: () => rouvrirDevis(d, rafraichir) });
    if (ligneCarnet) l.push({ libelle: tr("Modifier la date du carnet"), faire: () => ouvrirCarnet(d, rafraichir) });
    if (vouchers.length && droit.dossiers) l.push({ libelle: taxi ? tr("Noter les envois de la confirmation") : tr("Noter les envois des vouchers"), faire: () => ouvrirEnvois(vouchers, rafraichir) });
    const danger = [];
    if (droit.dossiers) danger.push(d.annule ? { libelle: tr("Rétablir le dossier"), faire: fenetre("ouvrirRetablissement") } : { libelle: taxi ? tr("Annuler la course") : excursions && moduleActif("reservations") ? tr("Annuler un service ou le dossier") : tr("Annuler le dossier"), faire: fenetre("ouvrirAnnulation"), danger: true });
    if (droit.dossiers && defaisable) danger.push({ libelle: tr("Défaire la dernière annulation"), faire: async () => (await import("./annuler-services.mjs")).defaire(defaisable, d.id) });
    if (droit.supprimer) danger.push({ libelle: tr("Supprimer le dossier"), faire: supprimerDossier, danger: true });
    return danger.length ? [...l, { groupe: tr("Annuler ou supprimer"), entrees: danger }] : l;
  };
  const boutonMenu = (classe) => {
    const b = h("button", { class: `f-ico f-menu-bouton ${classe}`, type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": tr("Autres actions"), title: tr("Autres actions"), onclick: async () => ouvrirMenuFiche(b, await entreesMenuFiche()) }, icone("ellipsis", 22));
    return h("span", { class: `f-menu-ancre ${classe}` }, b);
  };

  // Tête : le nom (vers la fiche client), la référence, le statut et la date hors excursions, la responsable, la conversation de l'Assistant.
  const premiere = rsDossier.filter((x) => x.statut !== "annule" && x.date_service).sort((a, b) => (a.date_service + (a.heure_pickup || "")).localeCompare(b.date_service + (b.heure_pickup || "")))[0];
  const quand = taxi && plage ? h("span", null, jourRelatif(plage.debut), premiere && premiere.date_service === plage.debut && premiere.heure_pickup ? `, ${String(premiere.heure_pickup).slice(0, 5)}` : "") : !excursions && !taxi && d.date_depart ? h("span", null, tr("Départ le {date}", { date: formatDate(d.date_depart) })) : null;
  const sousTitre = h("p", { class: "f-sous" }, h("span", { class: "num" }, excursions ? d.ref : sousTitreDossier(d)), (excursions && !taxi) || d.annule ? null : pastille(r.statut), quand, lienAgent);
  const titre = h(composer ? "h2" : "h1", { class: "f-titre" }, h("a", { class: "f-nom", href: `#/client/${client.id}`, title: tr("Fiche du client") }, h("span", null, nomClient(client)), icone("chevron-droite", 18)));
  const contact = h(
    "div",
    { class: "f-contact fiche-actions" },
    boutonDire,
    h("button", { class: "secondaire f-whatsapp", type: "button", title: tr("Écrire au client sur WhatsApp"), onclick: ecrireWhatsApp }, icone("whatsapp", 18), tr("WhatsApp")),
    tel ? null : h("p", { class: "f-sans-numero" }, client.telephone ? tr("{numero} : numéro sans indicatif, WhatsApp indisponible. Ajoutez +41, +33, +66…", { numero: client.telephone }) : tr("Sans numéro : WhatsApp propose de copier le message."))
  );
  // Dossier annulé : le bandeau le dit, avec le motif et l'argent encaissé.
  const bandeauAnnule = d.annule
    ? h("div", { class: "f-annule", role: "status" }, h("p", null, h("strong", null, tr("Dossier annulé")), derniereAnnulee ? [" ", tr("Annulé le {date} : {motif}.", { date: formatDate(String(derniereAnnulee.fait_le).slice(0, 10)), motif: derniereAnnulee.motif })] : null), droit.finances && r.recu > 0 ? h("p", null, tr("{montant} encaissés sur ce dossier. Si vous les rendez, enregistrez un remboursement dans les paiements.", { montant: fm(r.recu) })) : null)
    : null;
  const noteLue = () => (d.notes ? h("p", { class: "f-note" }, d.notes) : null);

  // ---- Les groupes : Services (Devis, Course), Documents, Paiements, Tâches (Notes), Historique ----
  const voirVouchers = (e) => aller("vouchers")(e);
  const avancement = taxi
        ? h(
            "ol",
            { class: "etapes" },
            etape(true, N_("Course enregistrée"), etapeCourse(regl, fm(r.surPlace))),
            etape(envoisVouchers.client >= vouchers.length && vouchers.length > 0, N_("Confirmation de réservation envoyée"), !vouchers.length ? tr("Elle se prépare depuis la course ci-dessous.") : [pluriel(vouchers.length, N_("{c} sur {n} envoyée au client"), N_("{c} sur {n} envoyées au client"), { c: envoisVouchers.client }), aRenvoyerTexte(envoisVouchers)].filter(Boolean).join(" · "), vouchers.length && droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirEnvois(vouchers, rafraichir) }, tr("Noter les envois")) : null),
            etape(reservations.length > 0 && reservations.every((x) => x.date_service && x.date_service < ajd), N_("Course faite"), plage ? (plage.fin !== plage.debut ? tr("Courses du {debut} au {fin}", { debut: formatDate(plage.debut), fin: formatDate(plage.fin) }) : tr("Service le {date}", { date: formatDate(plage.debut) })) : "", null)
          )
        : excursions
        ? h(
            "ol",
            // Secret : dans l'ordre du travail, comme l'étape suivante (vouchers, puis facture et paiement).
            { class: "etapes" },
            etape(envoisVouchers.complet, N_("Vouchers envoyés"), !vouchers.length ? tr("Les vouchers se préparent depuis les réservations du dossier.") : envoisVouchers.client || envoisVouchers.aRenvoyer ? [pluriel(envoisVouchers.total, N_("{c} sur {n} envoyé au client"), N_("{c} sur {n} envoyés au client"), { c: envoisVouchers.client }), aRenvoyerTexte(envoisVouchers)].filter(Boolean).join(" · ") : pluriel(vouchers.length, N_("{n} voucher à envoyer au client, rien n'est encore noté comme envoyé."), N_("{n} vouchers à envoyer au client, rien n'est encore noté comme envoyé.")), vouchers.length ? h("span", { class: "carte-actions" }, h("a", { class: "bouton secondaire petit", href: "#vouchers", onclick: voirVouchers }, tr("Voir les vouchers")), droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirEnvois(vouchers, rafraichir) }, tr("Noter les envois")) : null) : null),
            etape(!!facture, N_("Facture"), facture ? tr("Émise le {date}", { date: formatDate(facture.date_emission) }) + (facture.envoye_le ? tr(", envoyée le {date}", { date: formatDate(facture.envoye_le) }) : tr(", pas encore marquée envoyée")) : tr("À créer."), facture ? h("a", { class: "bouton secondaire petit", href: `#/doc/${facture.id}` }, tr("Ouvrir la facture")) : droit.docs ? h("button", { class: "secondaire petit", type: "button", onclick: creerFacture }, tr("Créer la facture")) : null),
            etape(r.statut === "solde" || r.statut === "sur_place", N_("Payée"), r.statut === "sur_place" ? tr("Rien à encaisser : le client paie les prestataires sur place.") : r.statut === "solde" ? tr("{montant} reçus", { montant: fm(r.recu) }) : r.recu > 0 ? tr("Partiellement payé : reçu {recu}, reste {reste}", { recu: fm(r.recu), reste: fm(r.reste) }) : attentePaiement(regl), r.statut !== "solde" && r.statut !== "sur_place" && droit.paiements ? h("a", { class: "bouton secondaire petit", href: "#form-paiement", onclick: (e) => { e.preventDefault(); ouvrirPaiement(); } }, tr("Enregistrer un paiement")) : null),
            etape(reservations.length > 0 && reservations.every((x) => x.date_service && x.date_service < ajd), N_("Service fait"), plage ? (plage.fin !== plage.debut ? tr("Services du {debut} au {fin}", { debut: formatDate(plage.debut), fin: formatDate(plage.fin) }) : tr("Service le {date}", { date: formatDate(plage.debut) })) : "", null)
          )
        : h(
        "ol",
        { class: "etapes" },
        ...(avecDevis ? [etape(!!devis, N_("Devis créé"), devis ? tr("Émis le {date}", { date: formatDate(devis.date_emission) }) : "", devis ? h("a", { class: "bouton secondaire petit", href: `#/doc/${devis.id}` }, tr("Ouvrir le devis")) : null)] : []),
        ...(avecDevis ? [etape(!!(devis && devis.envoye_le), N_("Devis envoyé au client"), devis && devis.envoye_le ? tr("Le {date}", { date: formatDate(devis.envoye_le) }) : tr("Une fois le PDF expédié, notez-le ici pour suivre les relances."), devis && !devis.envoye_le && droit.docs ? h("button", { class: "secondaire petit", type: "button", onclick: marquerEnvoye }, tr("Marquer comme envoyé")) : null)] : []),
        ...(avecDevis ? [etape(!!d.accepte_le, N_("Devis accepté"), d.accepte_le ? tr("Le {date}", { date: formatDate(d.accepte_le) }) + (echeance && r.recu < acompte ? tr(", acompte attendu avant le {date}", { date: formatDate(echeance) }) : "") : "", !d.accepte_le && droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: accepter }, tr("Le client a accepté")) : null)] : []),
        ...(acompte > 0 && droit.finances ? [etape(r.recu >= acompte, N_("Acompte reçu"), r.recu >= acompte && acompte > 0 ? tr("{montant} reçus", { montant: fm(r.recu) }) : acompte ? tr("{montant} attendus", { montant: fm(acompte) }) : tr("Le total du devis est à zéro."), r.recu < acompte && droit.paiements ? h("a", { class: "bouton secondaire petit", href: "#form-paiement", onclick: (e) => { e.preventDefault(); ouvrirPaiement(); } }, tr("Enregistrer un paiement")) : null)] : []),
        etape(!!facture, N_("Facture"), facture ? tr("Émise le {date}", { date: formatDate(facture.date_emission) }) + (facture.envoye_le ? tr(", envoyée le {date}", { date: formatDate(facture.envoye_le) }) : "") : tr("À créer quand la prestation est prête, ou dès l'acompte reçu."), facture ? h("a", { class: "bouton secondaire petit", href: `#/doc/${facture.id}` }, tr("Ouvrir la facture")) : droit.docs ? h("button", { class: "secondaire petit", type: "button", onclick: creerFacture }, tr("Créer la facture")) : null),
        etape(r.statut === "solde" || r.statut === "sur_place", N_("Dossier soldé"), r.statut === "sur_place" ? tr("Rien à encaisser, tout est payé sur place.") : r.statut === "solde" ? tr("Tout est encaissé.") : r.total ? tr("Reste {montant} à encaisser.", { montant: fm(r.reste) }) : "")
      );
  const sectionServices = moduleActif("reservations") ? sectionReservationsDossier(d, facture || devis || null) : null;
  // Taxi (maquette D) : la course en liste au-dessus de sa ligne de service (qui garde ses gestes) : date et heure, prise en charge, dépose,
  // personnes, bagages. Les champs vides ne paraissent pas, sauf le lieu de prise en charge qui manque. Pas de chauffeur : ils ne sont pas connus.
  const courseDl = () => {
    if (!taxi || !premiere) return null;
    const dt = premiere.details || {};
    return dl([
      [tr("Course"), premiere.libelle],
      [tr("Date et heure"), [jourRelatif(premiere.date_service), premiere.heure_pickup ? String(premiere.heure_pickup).slice(0, 5) : ""].filter(Boolean).join(", ")],
      [tr("Prise en charge"), premiere.lieu_pickup || h("span", { class: "attention" }, tr("Lieu à préciser"))],
      dt.drop_off || resumeTrajet(premiere) ? [tr("Dépose"), dt.drop_off || resumeTrajet(premiere)] : null,
      [tr("Personnes"), personnesTexte(premiere.personnes, langueActive())],
      dt.bagages ? [tr("Bagages"), dt.bagages] : null,
    ]);
  };
  const dl = (lignes) => h("dl", { class: "f-dl" }, lignes.filter(Boolean).map(([a, b]) => h("div", null, h("dt", null, a), h("dd", null, b))));
  const docRef = devis || facture;
  const lignesDevis = !excursions && !taxi && docRef && droit.finances
    ? h(
        "table",
        { class: "f-lignes" },
        h("thead", null, h("tr", null, h("th", { scope: "col" }, docRef.type === "devis" ? tr("Ligne du devis") : tr("Ligne de la facture")), h("th", { scope: "col", class: "num" }, tr("Prix {devise}", { devise: docRef.contenu.devise || r.devise })))),
        h("tbody", null, (docRef.contenu.lignes || []).filter((x) => x.kind !== "texte").map((x) => h("tr", null, h("td", null, x.libelle || "…"), h("td", { class: "num" }, x.offert ? tr("offert") : x.kind === "remise" ? `−${formatNombre(x.pct ? (totaux({ ...docRef.contenu, lignes: (docRef.contenu.lignes || []).filter((y) => y.kind !== "remise") }).net * x.pct) / 100 : montantLigne(x))}` : formatNombre(montantLigne(x)))))),
        h("tfoot", null, h("tr", null, h("td", null, tr("Total")), h("td", { class: "num" }, formatNombre(totaux(docRef.contenu).net))))
      )
    : null;
  const vouchersBloc =
    excursions && droit.finances
      ? h(
          "div",
          { id: "vouchers", class: "f-bloc" },
          h("div", { class: "f-bloc-tete" }, h("h3", null, taxi ? tr("Confirmation de réservation") : tr("Vouchers")), h("span", { class: "f-bloc-gestes" }, vouchers.length > 1 && window.matchMedia("(hover: hover)").matches ? h("button", { class: "lien", type: "button", onclick: () => imprimerTousLesVouchers(d.id) }, taxi ? tr("Toutes les confirmations de réservation en PDF") : tr("Tous les vouchers en PDF")) : null, vouchers.length && droit.dossiers ? h("button", { class: "lien", type: "button", onclick: () => ouvrirEnvois(vouchers, rafraichir) }, tr("Noter les envois")) : null)),
          vouchers.length
            ? h(
                "ul",
                { class: "f-docs" },
                vouchers.map((x) => {
                  const envoye = !!(x.envoi && x.envoi.le);
                  const modifie = !!(x.envoi && x.envoi.modifie);
                  const quand = x.reservation.date_service ? jourRelatif(x.reservation.date_service) : tr("date à fixer");
                  return h(
                    "li",
                    { "data-reservation": x.reservation.id },
                    icone("doc", 18),
                    h("span", { class: "f-doc-t" }, h("strong", null, `${estBookingConfirmation(x.reservation, x.type, reglages()) ? tr("Confirmation de réservation") : TITRES_VOUCHER[x.type] || "Voucher"} `, h("span", { class: "num" }, x.numero || numeroVoucher(d.ref, x.index))), h("small", null, [x.reservation.libelle, quand, x.reservation.heure_pickup ? `pickup ${x.reservation.heure_pickup}` : ""].filter(Boolean).join(", "), modifie ? h("span", { class: "attention" }, ", ", tr("modifié depuis l'envoi")) : envoye ? h("span", null, ", ", tr("envoyé le {date}", { date: formatDate(x.envoi.le) })) : h("span", { class: "attention" }, ", ", tr("pas encore envoyé"))), h("small", null, taxi ? tr("Payé au chauffeur") : r.statut === "solde" ? tr("Payé") : r.recu > 0 ? tr("Partiellement payé") : r.statut === "sur_place" ? tr("À payer sur place") : tr("En attente du paiement")), pastilleHotel(x)),
                    h("span", { class: "f-doc-a" }, droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: () => { const fermer = modal(tr("Réservation et voucher"), formulaireReservation(x.reservation, () => (fermer(), rafraichir())), { brouillon: `reservation:${x.reservation.id}` }); } }, tr("Modifier")) : null, h("button", { class: envoye && !modifie ? "secondaire petit" : "principal petit", type: "button", onclick: () => envoyerVoucher(x) }, envoye ? tr("Renvoyer") : tr("Envoyer")))
                  );
                })
              )
            : h("p", { class: "vide-court" }, tr("Aucun voucher : ils viennent des services du dossier.")),
          taxi ? h("p", { class: "aide" }, tr("La même confirmation se donne au client et au chauffeur. « Modifier » ouvre la course : lieu et heure de pickup, drop-off, passagers, bagages, prix.")) : h("details", { class: "aide-repli" }, h("summary", null, tr("Comment ça marche ?")), h("p", { class: "aide" }, tr("Le même voucher se donne au client et au prestataire. Les cases Paid, Deposit ou Pay on site suivent les paiements enregistrés sur la facture. « Modifier » ouvre la réservation avec les champs du voucher : chambre, drop-off, vol, bagages, type de tour ou de transfert, frais de parc, remarques.")))
        )
      : null;
  const documentsBloc =
    droit.finances && !taxi
      ? h(
          "div",
          { class: "f-bloc" },
          excursions ? h("div", { class: "f-bloc-tete" }, h("h3", null, tr("Factures"))) : null,
          r.documents.length ? h("ul", { class: "f-docs" }, [...r.documents.filter((x) => x.type === "devis").map((x) => ligneDoc(x, N_("Devis"))), ...r.documents.filter((x) => x.type === "facture").map((x) => ligneDoc(x, N_("Facture"))), ...r.documents.filter((x) => x.type === "facture_locale").map((x) => ligneDoc(x, N_("Facture locale")))]) : h("p", { class: "vide-court" }, tr("Aucun document.")),
          facture && !locale && droit.docs && !excursions ? h("p", { class: "f-gestes" }, h("button", { class: "secondaire petit", type: "button", onclick: creerLocale }, tr("Créer la facture locale"))) : null,
          !facture && droit.docs && !d.annule && excursions ? h("p", { class: "f-gestes" }, h("button", { class: "secondaire petit", type: "button", onclick: creerFacture }, tr("Créer la facture"))) : null
        )
      : null;
  const notesBloc = h("div", { class: "f-bloc f-notes" }, h("h3", null, tr("Notes internes")), champ(tr("Visibles seulement ici, jamais sur les documents"), notes));
  const paiementsBloc = droit.finances && !taxi ? h("div", { class: "f-bloc", id: "paiements-recus" }, h("h3", null, tr("Paiements reçus")), alertesPaiementsDossier(d, r, actionsRemboursement), resteGardeBloc, tableauPaiements, solderEcart, droit.paiements ? [ouvrirFormPaiement, zonePaiement] : null) : null;
  // Ce qu'on doit aux partenaires pour ce dossier, et « Payer » sans ouvrir la fiche d'un service (Jérémy, 01.12.2026). Droit « nets ».
  const aPayer = moduleActif("reservations") ? sectionAPayerDossier(d) : null;
  const historique = historiqueDossier();
  // Commission du dossier (droit « nets ») : prévue, reçue, à recevoir, l'écart et son motif, les services sans commission. La carte d'argent
  // n'en garde que le résumé ; le détail est ici, à côté des paiements.
  // En taxi, la carte d'argent dit déjà prévue, reçue et reste (et « Montant à saisir ») : le bloc ne paraît (dans « Course ») que pour un écart
  // et son motif (relecture du 07.12.2026 : la refonte l'avait perdu).
  const commissionBloc = !nets || (taxi && !(commission && (commission.ecart || commission.motifs.length || commission.sansCommission > 0)))
    ? null
    : commission
      ? h(
          "div",
          { class: "f-bloc resume-commission" },
          h("h3", null, tr("Commission")),
          commission.prevue || commission.recue || commission.ecart ? h("dl", { class: "f-argent" }, ligne(tr("Prévue"), fe(commission.prevue)), ligne(tr("Reçue"), fe(commission.recue)), commission.reste > 0 ? ligne(tr("À recevoir"), fe(commission.reste), "resume-reste") : ligne(tr("À recevoir"), tr("Tout reçu"), "resume-ok"), commission.ecart ? ligne(tr("Écart sur les commissions réglées"), fe(commission.ecart)) : null) : commission.sansCommission ? null : h("p", { class: "resume-detail" }, tr("Sans commission")),
          commission.motifs.length ? h("p", { class: "resume-detail" }, tr("Motif de l'écart : {motifs}", { motifs: commission.motifs.map((m) => [tr((MOTIFS_ECART.find(([k]) => k === m.motif) || [, m.motif])[1]), m.note].filter(Boolean).join(", ")).join(" ; ") })) : null,
          commission.sansCommission > 0 ? h("p", { class: "resume-detail" }, pluriel(commission.sansCommission, N_("{n} service payé sur place sans commission renseignée"), N_("{n} services payés sur place sans commission renseignée"))) : null,
          h("a", { class: "lien f-lien", href: "#services", onclick: aller("services") }, tr("Voir dans les services"))
        )
      : rsDossier.length ? h("div", { class: "f-bloc resume-commission" }, h("h3", null, tr("Commission")), h("p", { class: "resume-detail" }, tr("Aucun service payé sur place : pas de commission à recevoir."))) : null;
  const nbTaches = etat.db.taches.filter((t) => t.dossier_id === d.id && !t.fait).length;
  // Dans le panneau, la note se lit et s'écrit au-dessus des onglets : elle n'y est pas redite.
  const noteDansOnglets = () => (composer || !d.notes ? null : h("div", { class: "seulement-bureau f-bloc" }, h("h3", null, tr("Notes")), noteLue()));
  const groupes = [
    taxi
      ? { cle: "services", nom: tr("Course"), contenu: [courseDl(), sectionServices, alertesTaxi, commissionBloc] }
      : !excursions
        ? { cle: "services", nom: tr("Devis"), contenu: [dl([[tr("Voyage"), voyageTexte(d.bandeau, d.pays) || "…"], plage ? [tr("Dates"), dates] : null, effectifTexte ? [tr("Voyageurs"), effectifTexte] : null]), lignesDevis, docRef && (droit.finances || droit.docs) ? h("p", { class: "f-gestes" }, h("a", { class: "bouton secondaire petit", href: `#/doc/${docRef.id}` }, docRef.type === "devis" ? tr("Ouvrir le devis") : tr("Ouvrir la facture")), !facture && droit.docs && !d.annule ? h("button", { class: "secondaire petit", type: "button", onclick: creerFacture }, tr("Créer la facture")) : null) : null, sectionServices, noteDansOnglets()] }
        : { cle: "services", nom: tr("Services"), n: etats.total > 1 ? etats.total : null, contenu: [excursions && droit.finances && !rsDossier.length ? h("p", { class: "aide" }, tr("Un voucher par réservation (les frais de parc n'en ont pas). Créez d'abord les réservations ci-dessous.")) : null, sectionServices, noteDansOnglets()] },
    { cle: "documents", nom: tr("Documents"), n: null, contenu: [vouchersBloc, documentsBloc, sectionPieces(d)] },
    droit.finances && !taxi ? { cle: "paiements", nom: tr("Paiements"), n: paiements.length || null, contenu: [paiementsBloc, aPayer, commissionBloc] } : null,
    { cle: "taches", nom: taxi && !composer ? tr("Notes") : tr("Tâches"), n: nbTaches || null, contenu: composer ? [sectionTachesDossier(d.id)] : taxi ? [notesBloc, sectionTachesDossier(d.id)] : [sectionTachesDossier(d.id), notesBloc] },
    { cle: "historique", nom: tr("Historique"), contenu: [h("div", { class: "f-bloc" }, h("h3", null, tr("Avancement")), avancement), historique] },
  ].filter(Boolean);
  // Panneau : l'onglet choisi vaut d'un dossier à l'autre (on feuillette les paiements sans le rechoisir à chaque ligne).
  const zoneGroupes = groupesFiche(composer ? "panneau" : d.id, groupes);

  // Origine (téléphone) : qui a envoyé le client et les champs propres du dossier ; au bureau, le rail les porte.
  const apporteur = blocResumeApporteur(d);
  const origineBloc = apporteur ? h("section", { class: "f-origine seulement-mobile" }, h("h2", null, tr("Origine")), apporteur) : null;

  // ---- Étape suivante : rail au bureau, pied collé au téléphone ----
  // Un devis sans réponse n'a rien à encaisser (même règle que l'étape suivante et que la liste, relecture du 07.12.2026).
  const peutEncaisser = droit.finances && droit.paiements && !taxi && !ferme && r.reste > 0 && r.statut !== "sur_place" && r.statut !== "solde" && (!!d.accepte_le || !!facture);
  const encaisserIci = peutEncaisser && (!suivante || suivante.cle !== "paiement");
  const rembourserIci = actionsRemboursement && (!suivante || suivante.cle === "paiement");
  const encaisser = (classe) => h("button", { class: classe, type: "button", "data-geste": "paiement", onclick: () => ouvrirPaiement() }, tr("Encaisser"));
  const agence = !excursions && !taxi;
  const sousEtape = agence && suivante
    ? suivante.cle === "paiement"
      ? r.recu < acompte && echeance ? `${tr("Acompte attendu avant le")} ${formatDate(echeance)}` : echeanceSolde("texte")
      : voyageTexte(d.bandeau, d.pays) || d.ref
    : suivante && suivante.cle === "voucher" ? [suivante.voucher.reservation.libelle, suivante.voucher.reservation.date_service ? jourRelatif(suivante.voucher.reservation.date_service) : ""].filter(Boolean).join(", ") : suivante && (suivante.cle === "envoyer" || suivante.cle === "renvoyer") && (aEnvoyer || aRenvoyer) ? ((aEnvoyer || aRenvoyer).contenu || {}).numero || d.ref : "";
  const etapeRail = h(
    "section",
    { class: "f-etape", "aria-label": tr("Prochaine étape") },
    sousEtape ? h("p", null, sousEtape) : null,
    rembourserIci ? h("button", { class: "principal", type: "button", "data-geste": "rembourser", onclick: actionsRemboursement.rembourser }, tr("Rembourser")) : gesteSuivant ? h("button", { class: "principal", type: "button", "data-geste": suivante.cle, title: gesteSuivant.infobulle || null, onclick: gesteSuivant.faire }, suivante.cle === "paiement" ? tr("Encaisser") : gesteSuivant.rail || gesteSuivant.long) : d.annule && droit.dossiers ? h("button", { class: "principal", type: "button", onclick: fenetre("ouvrirRetablissement") }, tr("Rétablir le dossier")) : h("p", { class: "doux" }, tr("Rien à faire pour l'instant")),
    encaisserIci ? encaisser("secondaire") : null,
    relancerSolde,
    blocSansSuite || (boutonSansSuite || boutonCarnet ? h("div", { class: "resume-sous-action" }, boutonSansSuite || boutonCarnet) : ligneCarnet)
  );
  const clientRail = h(
    "section",
    { class: "f-client", "aria-label": tr("Client") },
    tel ? h("p", { class: "num fort" }, client.telephone) : h("p", { class: "attention" }, client.telephone ? tr("{numero}, sans indicatif", { numero: client.telephone }) : tr("Aucun numéro")),
    apporteur ? blocResumeApporteur(d) : null,
    h(
      "div",
      { class: "f-client-bas" },
      h("a", { class: "lien", href: `#/client/${client.id}` }, tr("Fiche du client")),
      h("details", { class: "f-plus" }, h("summary", null, tr("Détails")), dl([client.email ? [tr("E-mail"), h("a", { href: `mailto:${client.email}` }, client.email)] : null, [taxi ? tr("Course") : excursions ? tr("Dates des services") : tr("Séjour"), dates], effectifTexte ? [tr("Personnes"), effectifTexte] : null, moduleActif("reservations") ? [tr("Services"), etats.total ? pluriel(etats.total, N_("{n} service"), N_("{n} services")) : tr("Aucun service")] : null]))
    )
  );
  clientRail.querySelector(".f-plus .f-dl").append(suiviPar);
  const rail = h("aside", { class: "f-rail", "aria-label": tr("Argent et prochaine étape") }, droit.finances ? h("section", { class: "f-rail-argent", "aria-label": tr("À régler") }, carteArgent()) : null, etapeRail, clientRail);

  // Pied collé du téléphone : l'état de l'argent (reste, à rembourser, sur place, au chauffeur, soldé) et l'action suivante.
  const etatPied = !droit.finances
    ? null
    : taxi
      ? [tr("Au chauffeur"), fm(r.surPlace), ""]
      : aRendre > 0
        ? [tr("À rembourser"), fm(aRendre), "rembourser"]
        : r.reste > 0 && !ferme
          ? [tr("Reste à payer"), fm(r.reste), "du"]
          : r.statut === "sur_place"
            ? [tr("À payer sur place"), fm(sp.reste || r.surPlace), ""]
            : ferme
              ? rendu > 0 ? [tr("Remboursé"), fm(rendu), ""] : null
              : r.total > 0 ? ["", statutRenomme("dossier", "solde") || tr("Soldé"), "solde"] : null;
  const principalPied = rembourserIci
    ? h("button", { class: "principal", type: "button", onclick: actionsRemboursement.rembourser }, tr("Rembourser"))
    : gesteSuivant
      ? h("button", { class: "principal", type: "button", title: gesteSuivant.long, onclick: gesteSuivant.faire }, suivante.cle === "paiement" ? tr("Encaisser") : gesteSuivant.court)
      : d.annule && droit.dossiers
        ? h("button", { class: "secondaire", type: "button", onclick: fenetre("ouvrirRetablissement") }, tr("Rétablir"))
        : h("span", { class: "f-rien" }, tr("Rien à faire"));
  const pied = barreAction(etatPied ? h("span", { class: "f-pied-argent" }, etatPied[0] ? h("small", null, etatPied[0]) : null, h("strong", { class: etatPied[2] }, etatPied[1])) : h("span", { class: "f-pied-argent" }), encaisserIci ? encaisser("secondaire f-pied-encaisser") : null, principalPied);
  pied.classList.add("f-pied");
  if (encaisserIci) pied.classList.add("trois");
  if (encaisserIci && suivante && suivante.cle === "voucher") pied.classList.add("etages");

  if (composer)
    return composer({ dossier: d, client, resume: r, taxi, excursions, voir: droit.finances, tete: [titre, sousTitre, lienDossierLie(d)], contact, avant: [blocDemandesSite(d), bandeauAnnule], rail, notes: droit.dossiers || d.notes ? notesBloc : null, groupes: zoneGroupes, menu: droit.dossiers || droit.supprimer ? boutonMenu("pd-menu") : null, classe: taxi ? " f-taxi" : excursions ? " f-exc" : " f-agence" });

  const racine = h(
    "div",
    { class: `fiche-dossier${taxi ? " f-taxi" : excursions ? " f-exc" : " f-agence"}${taxi && rsDossier.filter((x) => x.statut !== "annule").length === 1 ? " f-course-seule" : ""}`, "data-titre": nomClient(client), "data-tete-propre": "" },
    h("div", { class: "f-barre" }, retour, h("span", { class: "f-barre-droite" }, navigation, boutonMenu("seulement-tel"))),
    h("div", { class: "f-tete" }, h("div", { class: "f-tete-nom" }, titre, sousTitre, lienDossierLie(d)), h("div", { class: "f-tete-gestes" }, contact, boutonMenu("seulement-grand"))),
    blocDemandesSite(d),
    bandeauAnnule,
    h(
      "div",
      { class: "f-grille" },
      h("div", { class: "f-gauche" }, droit.finances ? h("div", { class: "f-argent-tel", role: "region", "aria-label": tr("Résumé du dossier") }, carteArgent({ sansReste: r.reste > 0 && !ferme && aRendre <= 0 })) : null, h("div", { class: "f-note-tel" }, noteLue()), zoneGroupes, origineBloc),
      rail
    ),
    pied
  );
  // Ouverte depuis la Comptabilité : la coque ajoute son lien « Comptabilité » (app.mjs) après le rendu ; il prend la place du retour, dans la barre.
  if (depuisCompta)
    setTimeout(() => {
      const lien = racine.querySelector(":scope > .retour-compta");
      if (!lien || !retour.isConnected) return;
      lien.className = "retour-compta f-retour";
      lien.replaceChildren(icone("chevron-gauche", 20), h("span", null, tr("Comptabilité")));
      retour.replaceWith(lien);
    }, 0);
  const services = racine.querySelector("#services");
  const etapes = racine.querySelector(".etapes");
  if (etapes) resumerEtapes(etapes);
  // Les flèches du clavier au bureau, comme la maquette : ← et → passent au dossier voisin, hors d'un champ et sans fenêtre ouverte.
  // Une seule écoute à la fois : la fiche redessinée remplace la précédente, une fiche quittée l'enlève au premier appui.
  if (toucheFiche) document.removeEventListener("keydown", toucheFiche);
  toucheFiche = null;
  if (autour) {
    toucheFiche = (e) => {
      if (!racine.isConnected) return (document.removeEventListener("keydown", toucheFiche), (toucheFiche = null));
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector(".modal-fond, .f-menu")) return;
      if (e.target && e.target.closest && e.target.closest("input, textarea, select, [contenteditable], [role=menu], [role=tablist]")) return;
      const id = e.key === "ArrowLeft" ? autour.precedent : e.key === "ArrowRight" ? autour.suivant : null;
      if (id) (e.preventDefault(), allerAuVoisin(id));
    };
    document.addEventListener("keydown", toucheFiche);
  }
  // « Ouvrir le service » depuis la fiduciaire : « #/dossier/<id>?service=<réservation> » amène à sa ligne « À payer aux partenaires »
  // (là où le paiement se note), sinon à sa carte, et la met en évidence. Relecture R446-03.
  const vise = /[?&]service=([\w-]+)(&|$)/.exec(location.hash);
  if (vise)
    setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      // Une seule fois par visite (relecture R446-B10) : un écran redessiné (synchronisation, paiement noté) ne ramène pas au service.
      // L'adresse reste telle quelle : la changer ferait prendre le redessin pour une autre page, qui remonterait en haut.
      const visite = `${(history.state || {}).gestionEntree || 0} ${location.hash}`;
      if (visite === derniereVisiteVisee) return;
      const cible = racine.querySelector(`.pp-ligne[data-reservation="${vise[1]}"]`) || racine.querySelector(`[data-reservation="${vise[1]}"]`);
      if (!cible || !cible.isConnected) return;
      derniereVisiteVisee = visite;
      ouvrirSection(cible);
      cible.classList.add("service-vise");
      cible.setAttribute("tabindex", "-1");
      cible.focus({ preventScroll: true });
      cible.scrollIntoView({ block: "center" });
      // « Il manque un prix » : la fiche du service s'ouvre sur le champ à remplir, et l'écran Comptabilité revient une fois enregistré (RC-C05).
      const champ = (/[?&]modifier=(prix|prestataire|net|date|commission)(&|$)/.exec(location.hash) || [])[1];
      const service = champ && peut("dossiers.ecrire") && etat.db.reservations.find((x) => x.id === vise[1]);
      if (service) ouvrirModification(service, () => revenirALaCompta() || rafraichir(), champ);
    })), 0);
  // « Noter un paiement » depuis l'écran WhatsApp (preuve de paiement envoyée par le client) : « #/dossier/<id>?paiement=1 » ouvre la section
  // des paiements et met le curseur sur le montant, déjà prérempli avec ce qui reste à payer. Après le placement du défilement par app.mjs.
  // « ?paiement=rembourser » (les gestes « Rembourser » des listes, d'Aujourd'hui et du panneau) ouvre le remboursement, pas un paiement reçu
  // (relecture du 07.12.2026) ; « ?paiement=1 » sur un dossier qui n'a plus rien à encaisser mais de l'argent à rendre fait de même.
  const versPaiement = /[?&]paiement=(1|rembourser)(&|$)/.exec(location.hash);
  if (versPaiement && droit.paiements)
    setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!formPaiement.isConnected) return;
      if ((actionsRemboursement || Number(d.trop_percu) > 0) && (versPaiement[1] === "rembourser" || !(r.reste > 0))) {
        sensP.value = "rembourse";
        majSens();
        return ouvrirPaiement();
      }
      ouvrirPaiement({ defiler: false });
      formPaiement.scrollIntoView({ block: "center" });
    })), 0);
  // Depuis le module Fiduciaire : « ?services=1 » mène aux services (corriger le net prévu) et « ?apayer=1 » à « À payer aux partenaires »
  // (répondre pour une sortie en banque). Une ancre collée à l'adresse (« #/dossier/<id>#services ») ne mène à aucun écran.
  const viser = /[?&]services=1(&|$)/.test(location.hash) ? services : /[?&]apayer=1(&|$)/.test(location.hash) ? racine.querySelector(".a-payer-partenaires") : null;
  if (viser)
    setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!viser.isConnected) return;
      ouvrirSection(viser);
      viser.scrollIntoView({ block: "start" });
    })), 0);
  return racine;
}


// ---- Refonte fidèle à la maquette (07.12.2026) : retour, menu « … », groupes de la fiche -------------------------------------------------

// Le retour revient à l'écran d'origine avec son état : history.back() quand l'entrée précédente est bien cet écran (lue par l'API Navigation
// quand le navigateur l'a), sinon son adresse. Sans l'API : retour, puis l'adresse si l'écran atteint n'est pas l'origine.
const ecranDe = (adresse) => String(adresse || "").split("?")[0];
export function revenirA(href) {
  const nav = typeof window !== "undefined" ? window.navigation : null;
  const premiere = !((history.state || {}).gestionEntree > 1);
  if (nav && nav.currentEntry && typeof nav.entries === "function") {
    const pile = nav.entries().map((x) => (x.url ? new URL(x.url).hash || "#/" : ""));
    const i = rangDeRetour(pile, nav.currentEntry.index, href);
    if (i !== null) return history.go(i - nav.currentEntry.index);
    location.hash = href;
    return;
  }
  if (premiere) {
    location.hash = href;
    return;
  }
  let arrive = false;
  const verifier = () => {
    if (arrive) return;
    arrive = true;
    if (ecranDe(location.hash || "#/") !== ecranDe(href)) location.hash = href;
  };
  window.addEventListener("hashchange", verifier, { once: true });
  // Rien ne bouge (aucune entrée avant dans l'outil) : l'adresse.
  setTimeout(() => !arrive && ((arrive = true), window.removeEventListener("hashchange", verifier), (location.hash = href)), 600);
  history.back();
}

// L'origine posée par une liste ne vaut que si la fiche vient bien de cette liste : quand le navigateur a l'API Navigation, l'entrée
// d'avant doit être l'écran de la liste (ouverte depuis la fiche client, la recherche ou WhatsApp, la fiche retombe sur Dossiers). Le
// verdict est gardé pour l'entrée de l'historique : un aller-retour par un document ne le change pas, les flèches (location.replace) non plus.
const verdicts = new Map();
let toucheFiche = null;
// La provenance appartient à l'entrée d'historique de la fiche (history.state) : un passage par la fiche client (qui pose sa propre liste),
// par un devis, ou une fenêtre « Modifier » (qui ajoute une entrée à la même adresse) ne la changent plus (audit du 07.12.2026).
let origineHeritee = null; // posée par les flèches précédent et suivant, pour l'entrée qu'elles remplacent
function origineDeLEntree(id) {
  const memo = (history.state || {}).ficheOrigine || null;
  const o = origineRetenue({ memo, heritee: origineHeritee, verifiee: origineVerifiee(lireOrigine()), id });
  origineHeritee = null;
  if (o && o !== memo) history.replaceState({ ...(history.state || {}), ficheOrigine: o }, "");
  return o;
}
function origineVerifiee(o) {
  if (!o) return null;
  const nav = typeof window !== "undefined" ? window.navigation : null;
  if (!nav || !nav.currentEntry || typeof nav.entries !== "function") return o;
  const cle = `${nav.currentEntry.key}|${o.href}`;
  if (!verdicts.has(cle)) {
    const avant = nav.entries()[nav.currentEntry.index - 1];
    let ok = false;
    try {
      ok = !!(avant && avant.url && ecranDe(new URL(avant.url).hash || "#/") === ecranDe(o.href));
    } catch {
      ok = false;
    }
    verdicts.set(cle, ok);
  }
  return verdicts.get(cle) ? o : null;
}

// Le menu « … » de la fiche : une liste sous le bouton, fermée par Échap, un clic ailleurs ou le choix d'une entrée. Flèches haut et bas.
function ouvrirMenuFiche(bouton, entrees) {
  const ancre = bouton.parentElement;
  const deja = ancre.querySelector(".f-menu");
  if (deja) return fermerMenu(deja, bouton);
  if (!entrees.length) return;
  const items = [];
  const menu = h("div", { class: "f-menu", role: "menu", "aria-label": tr("Autres actions") });
  const poser = (x, ou) => {
    if (x.groupe) {
      const g = h("div", { role: "group", "aria-label": x.groupe, class: "f-menu-groupe" });
      ou.append(h("hr", { role: "separator" }), g);
      return x.entrees.forEach((y) => poser(y, g));
    }
    const b = x.noeud || h("button", { type: "button", class: `f-menu-item${x.danger ? " danger" : ""}`, onclick: x.faire }, x.libelle);
    b.setAttribute("role", "menuitem");
    b.classList.add("f-menu-item");
    b.addEventListener("click", () => fermerMenu(menu, bouton, false));
    items.push(b);
    ou.append(b);
  };
  for (const x of entrees) poser(x, menu);
  const ailleurs = (e) => !menu.contains(e.target) && !bouton.contains(e.target) && fermerMenu(menu, bouton, false);
  const touche = (e) => {
    if (e.key === "Escape") return (e.preventDefault(), e.stopPropagation(), fermerMenu(menu, bouton));
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
  };
  menu._quitter = () => (document.removeEventListener("pointerdown", ailleurs, true), menu.removeEventListener("keydown", touche));
  document.addEventListener("pointerdown", ailleurs, true);
  menu.addEventListener("keydown", touche);
  ancre.append(menu);
  bouton.setAttribute("aria-expanded", "true");
  items[0].focus();
}
function fermerMenu(menu, bouton, rendreFocus = true) {
  if (!menu.isConnected) return;
  menu._quitter();
  menu.remove();
  bouton.setAttribute("aria-expanded", "false");
  if (rendreFocus) bouton.focus();
}

// Les groupes de la fiche : sections repliables au téléphone, onglets au bureau (fiche.css choisit selon la largeur). Ce qui est ouvert
// et l'onglet choisi sont gardés par dossier pour l'onglet du navigateur : revenir à la fiche les retrouve.
const CLE_GROUPES = "gestion-fiche-groupes";
const lireGroupes = (id) => {
  try {
    const x = JSON.parse(sessionStorage.getItem(`${CLE_GROUPES}:${id}`) || "null");
    return x && typeof x.onglet === "string" && Array.isArray(x.ouverts) ? x : null;
  } catch {
    return null;
  }
};
function groupesFiche(id, groupes) {
  const etat_ = lireGroupes(id) || { onglet: groupes[0].cle, ouverts: [groupes[0].cle] };
  if (!groupes.some((g) => g.cle === etat_.onglet)) etat_.onglet = groupes[0].cle;
  const garder = () => {
    try {
      sessionStorage.setItem(`${CLE_GROUPES}:${id}`, JSON.stringify(etat_));
    } catch {
      /* stockage refusé : l'état ne survit pas au retour, rien d'autre */
    }
  };
  const onglets = h("div", { class: "f-onglets", role: "tablist", "aria-label": tr("Sections du dossier") });
  const sections = [];
  const tabs = [];
  const maj = () => {
    sections.forEach((s, i) => {
      const cle = groupes[i].cle;
      const ouverte = etat_.ouverts.includes(cle);
      s.classList.toggle("ouverte", ouverte);
      s.classList.toggle("actif", etat_.onglet === cle);
      s._bouton.setAttribute("aria-expanded", String(ouverte));
      tabs[i].setAttribute("aria-selected", String(etat_.onglet === cle));
      tabs[i].tabIndex = etat_.onglet === cle ? 0 : -1;
    });
  };
  groupes.forEach((g, i) => {
    const idCorps = `f-groupe-${g.cle}`;
    const compte = () => (g.n ? h("span", { class: "n" }, String(g.n)) : null);
    const corps = h("div", { class: "f-groupe-corps", id: idCorps }, g.contenu.filter(Boolean));
    const bouton = h("button", { type: "button", class: "f-groupe-titre", "aria-controls": idCorps, onclick: () => ((etat_.ouverts = etat_.ouverts.includes(g.cle) ? etat_.ouverts.filter((x) => x !== g.cle) : [...etat_.ouverts, g.cle]), garder(), maj()) }, h("span", null, g.nom, g.n ? " " : null, compte()), icone("chevron", 18));
    const section = h("section", { class: "f-groupe", "data-groupe": g.cle }, h("h2", { class: "f-groupe-h" }, bouton), corps);
    section._bouton = bouton;
    section._groupe = { ouvrir: () => ((etat_.onglet = g.cle), etat_.ouverts.includes(g.cle) || etat_.ouverts.push(g.cle), garder(), maj()) };
    const tab = h("button", { type: "button", role: "tab", class: "f-onglet", id: `f-onglet-${g.cle}`, "aria-controls": idCorps, onclick: () => ((etat_.onglet = g.cle), garder(), maj()) }, g.nom, g.n ? " " : null, compte());
    tab.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      e.stopPropagation();
      const j = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[j].focus();
      tabs[j].click();
    });
    sections.push(section);
    tabs.push(tab);
    onglets.append(tab);
  });
  maj();
  return h("div", { class: "f-groupes" }, onglets, sections);
}
