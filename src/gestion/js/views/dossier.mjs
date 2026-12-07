import { etat, resumeDossier, modifier, inserer, supprimer, nomClient, naviguer, paiementsRetiresDe, annulationsDe, gardeDe, reglages, peut, equipe, chargerDossier, moduleActif, modeExcursions, modeTaxi, netReservation, estAdmin, clientParId, etiquetteClient, estSuperAdmin } from "../etat.mjs";
import { estBookingConfirmation } from "../taxi-calc.mjs";
import { h, champ, modal, confirmer, toast, num, icone, barreAction, suivreLargeur, erreurChamp, auDessusDesBarres } from "../ui.mjs";
import { formatMontant, formatDate, formatJourMois, aujourdhui, acompteDu, echeanceAcompte, totaux, arrondi, nouvelleRef, tauxVers, acceptationAuPaiement, payeSansFacture } from "../calc.mjs";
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
import { pastille, vide, sousTitreDossier, plierSections, resumerEtapes, introuvable } from "./commun.mjs";
import { margeDocument, chiffres as numeroDe } from "../partenaires-calc.mjs";
import { supprimerDocument } from "./document-suppression.mjs";
import { ouvrirModification, sectionReservationsDossier, formulaireReservation, ajouterServices } from "./reservations.mjs";
import { etatsServices, datesResume, personnesDossier, commissionDossier, actionSuivante, varianteFacture, factureARenvoyer } from "../dossier-resume-calc.mjs";
import { MOTIFS_ECART } from "../encaisser-calc.mjs";
import { vouchersDuDossier, imprimerTousLesVouchers } from "./voucher.mjs";
import { envoyerVoucher } from "./voucher-envoi.mjs";
import { aMoi, prenomEquipe } from "../agent-equipe-calc.mjs";
import { envoyerDocument } from "./document-envoi.mjs";
import { numeroVoucher, TITRES_VOUCHER, etatEnvoisVouchers, surPlaceApresAcompte, surPlaceAnnule } from "../operations-calc.mjs";
import { ouvrirEnvois } from "./envois-vouchers.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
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
import { revenirALaCompta } from "../retour-compta.mjs";
import { alertesPaiementsDossier } from "./paiement-service.mjs";
import { sectionAPayerDossier, TITRE_A_PAYER, messageRefus } from "./paiement-partenaire.mjs";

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

// La visite « Ouvrir le service » déjà ancrée : l'entrée d'historique et l'adresse.
let derniereVisiteVisee = "";

// Ouvre la section repliée qui contient `el` avant d'y aller. plierSections crée des `.repli-section`, pas des `<details>`
// (relecture de la PR #360 : « Noter un paiement » laissait « Paiements reçus » fermée).
function ouvrirSection(el) {
  const repli = el.closest(".repli-section");
  if (repli && repli._repli && !repli._repli.estOuvert()) repli._repli.ouvrir(true);
  const details = el.tagName === "DETAILS" ? el : el.closest("details");
  if (details) details.open = true;
}

function ficheDossierVue(id) {
  const r = resumeDossier(id);
  if (!r) return introuvable(tr("Dossier introuvable"), tr("Il a peut-être été supprimé."), h("a", { class: "bouton secondaire", href: "#/dossiers" }, tr("Retour aux dossiers")));
  const { dossier: d, client, paiements } = r;
  const fm = (n, code) => formatMontant(n, code || r.devise);
  // Ce que le rôle de la personne permet de faire sur ce dossier.
  const droit = { dossiers: peut("dossiers.ecrire"), docs: peut("documents.ecrire"), paiements: peut("paiements.ecrire"), finances: peut("finances.voir"), supprimer: peut("dossiers.supprimer") };
  const responsable = h("span", null);
  equipe().then((gens) => {
    const p = gens.find((x) => x.user_id === d.responsable_id);
    responsable.textContent = p ? tr(" · Responsable : {x}", { x: p.nom || p.email }) : "";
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
  // Marge du dossier : total du document qui fait foi moins les nets des lignes de partenaires, pour qui voit les nets.
  const docMarge = facture || devis;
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
      h(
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
      ),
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
    // Un remboursement propose d'abord ce que la base dit à rendre (alerte « à rembourser »), sinon tout le reçu.
    montantP.value = rembourse ? (Number(d.a_rembourser) > 0 ? d.a_rembourser : r.recu > 0 ? r.recu : "") : manque > 0 && !origineD.value ? manque : "";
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
  const largePaiement = window.matchMedia("(min-width: 720px)");
  let paiementOuvert = false;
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
  suivreLargeur("(min-width: 720px)", formPaiement, majPaiement);
  majPaiement();
  const ouvrirPaiement = ({ defiler = true } = {}) => {
    paiementOuvert = true;
    majPaiement();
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
  const ligneDoc = (doc, libelle) => {
    const t = totaux(doc.contenu, doc.type === "facture" && doc.contenu.montant_recu != null ? doc.contenu.montant_recu : 0);
    return h(
      "tr",
      null,
      h("td", { "data-label": tr("Document") }, h("a", { class: "lien-doc", href: `#/doc/${doc.id}` }, tr(libelle))),
      h("td", { "data-label": tr("Émis le") }, formatDate(doc.date_emission)),
      // Modifié depuis l'envoi : le client a encore l'ancienne version (« Renvoyer » dans l'éditeur). Facture locale en retard sur la facture.
      h("td", { "data-label": tr("Envoyé le") }, doc.envoye_le ? formatDate(doc.envoye_le) : tr("Pas encore"), etatEnvoi(doc).modifie ? h("span", { class: "tag alerte" }, tr("modifié depuis l'envoi")) : null, doc.type === "facture_locale" && localeEnRetard(doc, facture) ? h("span", { class: "tag alerte" }, tr("facture modifiée depuis")) : null),
      h("td", { class: "num", "data-label": tr("Total") }, fm(t.net, doc.contenu.devise)),
      h("td", { class: "action-cellule" }, h("a", { class: "bouton secondaire petit", href: `#/doc/${doc.id}` }, tr("Ouvrir")), h("button", { class: "secondaire petit", type: "button", onclick: () => envoyerDoc(doc) }, doc.type === "facture_locale" ? "PDF" : tr("Envoyer")), peut("documents.supprimer") ? h("button", { class: "secondaire petit danger-texte", type: "button", onclick: () => supprimerDocument(doc, rafraichir) }, tr("Supprimer")) : null)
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
  const bloc = (classe, libelle, ...contenu) => h("div", { class: `resume-bloc ${classe}` }, h("p", { class: "resume-libelle" }, libelle), ...contenu);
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
  const suivante = actionSuivante({ annule: !!d.annule, statut: r.statut, aEnvoyer, aRenvoyer, avecDevis, devisEnvoye: !!(devis && devis.envoye_le), accepte: !!d.accepte_le, facture: !!facture, acompteRecu, reservations: rsDossier, vouchers, reste: r.reste, excursions, taxi, droit });
  // Devis sans réponse : « Sans suite » à côté de l'étape suivante. Une fois classé, le résumé dit depuis quand et pourquoi, et propose de rouvrir.
  const sansSuiteOk = droit.dossiers && sansSuiteDisponible(d, baseDistante());
  const boutonSansSuite = sansSuiteOk && peutClasser({ annule: !!d.annule, statut: r.statut }) && devis && devis.envoye_le ? h("button", { class: "secondaire", type: "button", onclick: () => ouvrirSansSuite(d, rafraichir) }, tr("Classer sans suite")) : null;
  const blocSansSuite =
    r.statut === "sans_suite"
      ? h(
          "div",
          { class: "resume-action resume-sans-suite" },
          h("p", { class: "resume-libelle" }, tr("Sans suite")),
          h("p", { class: "resume-valeur" }, d.sans_suite_motif ? tr("Classé sans suite le {date} : {motif}", { date: formatDate(d.sans_suite_le), motif: tr(d.sans_suite_motif) }) : tr("Classé sans suite le {date}", { date: formatDate(d.sans_suite_le) })),
          sansSuiteOk ? h("button", { class: "principal", type: "button", onclick: () => rouvrirDevis(d, rafraichir) }, tr("Rouvrir le devis")) : null
        )
      : null;
  // Solde : une fois le carnet de voyage envoyé, le solde est dû ce jour-là (les conditions disent « à la réception du carnet »).
  const carnetOk = droit.dossiers && !excursions && carnetDisponible(d, baseDistanteCarnet());
  const boutonCarnet = carnetOk && !d.carnet_envoye_le && peutNoter({ annule: !!d.annule, statut: r.statut, total: r.total, reste: r.reste }) ? h("button", { class: "secondaire", type: "button", onclick: () => ouvrirCarnet(d, rafraichir) }, tr("Carnet envoyé")) : null;
  const ligneCarnet = carnetOk && d.carnet_envoye_le && !d.annule ? h("div", { class: "resume-sous-action resume-carnet" }, h("p", { class: "resume-detail" }, tr("Carnet envoyé le {date}", { date: formatDate(d.carnet_envoye_le) })), h("button", { class: "lien", type: "button", onclick: () => ouvrirCarnet(d, rafraichir) }, tr("Modifier"))) : null;
  // Le geste de l'étape suivante : un libellé complet dans le résumé, un libellé court dans la barre du bas du téléphone
  // (à 375 px, le bouton principal tient environ 15 caractères ; le libellé complet reste dans le title).
  // Voucher : le libellé court dit lequel, par sa date (« Envoyer le voucher du 27/11 », relecture de la PR #360).
  const voucherCourt = (jour) => {
    const date = jour ? formatJourMois(jour) : "";
    if (taxi) return date ? tr("Envoyer la confirmation du {date}", { date }) : tr("Envoyer la confirmation");
    return date ? tr("Envoyer le voucher du {date}", { date }) : tr("Envoyer le voucher");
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
        return { long: suivante.voucher.envoi && suivante.voucher.envoi.modifie ? tr("Renvoyer le voucher modifié : {libelle}", { libelle: suivante.voucher.reservation.libelle }) : taxi ? tr("Envoyer la confirmation de réservation : {libelle}", { libelle: suivante.voucher.reservation.libelle }) : tr("Envoyer le voucher : {libelle}", { libelle: suivante.voucher.reservation.libelle }), court: voucherCourt(suivante.voucher.reservation.date_service), faire: () => envoyerVoucher(suivante.voucher) };
      case "facture":
        return { long: tr("Créer la facture"), court: tr("Créer la facture"), faire: creerFacture };
      default:
        return { long: tr("Enregistrer un paiement"), court: tr("Noter un paiement"), faire: () => ouvrirPaiement() };
    }
  })();
  const boutonSuivant = !gesteSuivant
    ? null
    : h(
        "div",
        // Sur téléphone, l'étape suivante est déjà dans la barre du bas : on ne la répète pas.
        { class: "resume-action seulement-bureau" },
        h("p", { class: "resume-libelle" }, tr("Prochaine étape")),
        h("button", { class: "principal", type: "button", onclick: gesteSuivant.faire }, gesteSuivant.long)
      );
  const blocs = [
    bloc("resume-client", tr("Client"), h("a", { class: "resume-titre", href: `#/client/${client.id}` }, nomClient(client)), tel ? h("a", { class: "resume-contact", href: `tel:${tel}` }, icone("telephone", 16), client.telephone) : client.telephone ? h("p", { class: "resume-detail" }, tr("{numero} : numéro sans indicatif, appel et WhatsApp indisponibles. Ajoutez +41, +33, +66…", { numero: client.telephone })) : null, client.email ? h("a", { class: "resume-contact", href: `mailto:${client.email}` }, client.email) : null),
    // Taxi : une course ; Secret : les dates de ses services ; ZTP : le séjour.
    bloc("resume-sejour", taxi ? tr("Course") : excursions ? tr("Dates des services") : tr("Séjour"), h("p", { class: "resume-valeur" }, dates), effectifTexte ? h("p", { class: "resume-detail" }, effectifTexte) : null),
    moduleActif("reservations")
      ? bloc("resume-services", tr("Services"), h("a", { class: "resume-lien", href: "#services", onclick: aller("services") }, etats.total ? h("strong", null, pluriel(etats.total, N_("{n} service"), N_("{n} services"))) : h("strong", null, tr("Aucun service")), null))
      : null,
    !droit.finances
      ? null
      : taxi
        ? bloc("resume-argent", tr("Prix de la course"), h("dl", null, ligne(tr("Payé au chauffeur"), fm(r.surPlace))), phrasePaiementChauffeur(regl) ? h("p", { class: "resume-detail" }, phrasePaiementChauffeur(regl)) : null)
      : bloc(
          "resume-argent",
          tr("À régler"),
          h(
            "dl",
            null,
            ligne(tr("Total"), fm(r.total)),
            acompte > 0 && r.statut !== "sur_place" ? ligne(tr("Acompte ({acompte_pct}%)", { acompte_pct: r.pct ?? regl.conditions.acompte_pct }), fm(acompte)) : null,
            ligne(tr("Reçu"), fm(r.recu)),
            // « Tout sur place » : rien à encaisser chez nous, ni reste ni couleur d'alerte.
            r.statut === "sur_place" ? ligne(tr("Reste à payer"), tr("Rien chez nous"), "resume-ok") : ligne(tr("Reste à payer"), fm(r.reste), r.reste > 0 ? "resume-reste" : null),
            // Le reste réel sur place : l'acompte déjà imputé par la base à ces services (parts du résumé) n'est plus à payer au départ.
            sp.reste > 0 || sp.verse > 0 ? ligne(tr("À payer sur place"), sp.verse > 0 ? [fm(sp.reste), h("span", { class: "resume-sous-valeur" }, tr("acompte de {montant} déjà déduit", { montant: fm(sp.verse) }))] : fm(sp.reste)) : null,
            // Solde dû dès l'envoi du carnet (seulement quand il reste quelque chose à régler).
            d.carnet_envoye_le && r.reste > 0 && !d.annule && r.statut !== "sur_place" ? ligne(tr("Solde dû dès le"), formatDate(d.carnet_envoye_le)) : null,
            ...ligneMarge.map(([l, v, det]) => ligne(l, det ? `${v} · ${det}` : v))
          ),
          // De l'argent reçu sans facture : à régulariser, sinon rien ne le rattache à un document.
          payeSansFacture({ recu: r.recu, documents: r.documents, annule: !!d.annule }) ? h("p", { class: "resume-detail" }, tr("Payé sans facture : créez la facture de ce dossier.")) : null
        ),
    !nets
      ? null
      : commission
        ? h(
            "div",
            { class: "resume-bloc resume-commission" },
            h("p", { class: "resume-libelle" }, tr("Commission")),
            // Rien de prévu ni de reçu : pas de colonne de zéros (« À recevoir THB 0 » en vert, audit mobile n° 37), seulement les explications dessous.
            commission.prevue || commission.recue || commission.ecart
              ? h("dl", null, ligne(tr("Prévue"), fm(commission.prevue)), ligne(tr("Reçue"), fm(commission.recue)), commission.reste > 0 ? ligne(tr("À recevoir"), fm(commission.reste), "resume-reste") : ligne(tr("À recevoir"), tr("Tout reçu"), "resume-ok"), commission.ecart ? ligne(tr("Écart sur les commissions réglées"), fm(commission.ecart)) : null)
              : null,
            commission.motifs.length ? h("p", { class: "resume-detail" }, tr("Motif de l'écart : {motifs}", { motifs: commission.motifs.map((m) => [tr((MOTIFS_ECART.find(([k]) => k === m.motif) || [, m.motif])[1]), m.note].filter(Boolean).join(", ")).join(" ; ") })) : null,
            commission.sansCommission > 0 ? h("p", { class: "resume-detail" }, pluriel(commission.sansCommission, N_("{n} service payé sur place sans commission renseignée"), N_("{n} services payés sur place sans commission renseignée"))) : null,
            h("a", { class: "resume-lien-bas", href: "#services", onclick: aller("services") }, tr("Voir dans les services"), icone("fleche", 14))
          )
        : rsDossier.length ? bloc("resume-commission", tr("Commission"), h("p", { class: "resume-detail" }, tr("Aucun service payé sur place : pas de commission à recevoir."))) : null,
    blocResumeApporteur(d),
  ].filter(Boolean);
  const resume = h("div", { class: "resume-dossier", role: "region", "aria-label": tr("Résumé du dossier") }, h("div", { class: "resume-grille" }, blocs), boutonSuivant, blocSansSuite || (boutonSansSuite || boutonCarnet ? h("div", { class: "resume-sous-action" }, boutonSansSuite || boutonCarnet) : ligneCarnet));

  // « À rembourser » : le formulaire de remboursement déjà rempli, ou « Garder le reste » (frais, acompte retenu) qui ferme l'alerte avec un motif.
  const aRendre = Number(d.a_rembourser) || 0;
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
    if (await confirmer(etat.store.mode === "supabase" ? tr("Supprimer ce dossier avec ses documents, ses paiements et ses réservations ? Il reste {jours} jours dans la corbeille (Réglages, onglet Sauvegarde) et peut être restauré pendant ce temps. Ensuite, tout disparaît pour de bon, paiements, factures et fichiers joints compris.", { jours }) + argent + parties + fiduciaire : tr("Supprimer ce dossier avec ses documents et ses paiements ? En démonstration, il ne peut pas être restauré.") + parties, facturesParties.length ? tr("Supprimer quand même") : tr("Supprimer le dossier"), true)) {
      // La base refuse quand un net du dossier est rapproché d'une ligne de banque (migration 236, relecture R404-10) : le refus se
      // dit dans la langue de l'écran, le dossier reste ouvert.
      try {
        await supprimer("dossiers", d.id);
      } catch (err) {
        return toast(tr("Suppression impossible : {message}", { message: messageRefus(err) }), true);
      }
      // Le ménage de la corbeille vient peut-être de mettre en file les fichiers d'anciens dossiers : l'administration générale les efface aussitôt.
      if (estSuperAdmin() && etat.store.viderFichiers) etat.store.viderFichiers().catch(() => {});
      naviguer("#/dossiers");
      toast(tr("Dossier supprimé."));
    }
  };
  const zoneAnnuler = !(droit.dossiers || droit.supprimer)
    ? null
    : h(
        "section",
        { class: "zone-danger" },
        h("h2", null, d.annule ? tr("Dossier annulé") : tr("Annuler ou supprimer")),
        d.annule && derniereAnnulee ? h("p", { class: "aide" }, tr("Annulé le {date} : {motif}.", { date: formatDate(String(derniereAnnulee.fait_le).slice(0, 10)), motif: derniereAnnulee.motif })) : null,
        d.annule && r.recu > 0 ? h("p", { class: "aide" }, tr("{montant} encaissés sur ce dossier. Si vous les rendez, enregistrez un remboursement dans les paiements.", { montant: fm(r.recu) })) : null,
        !d.annule && facturesParties.length && droit.supprimer && droit.dossiers ? h("p", { class: "aide" }, tr("Une facture est déjà partie chez le client. Annulez le dossier plutôt que de le supprimer : l'annulation garde la facture, les paiements et l'historique. Supprimer les efface de partout, pièces comptables comprises.")) : null,
        h(
          "div",
          { class: "actions gauche" },
          !droit.dossiers ? null : d.annule ? h("button", { class: "principal", type: "button", onclick: fenetre("ouvrirRetablissement") }, tr("Rétablir le dossier")) : h("button", { class: "secondaire", type: "button", onclick: fenetre("ouvrirAnnulation") }, excursions && moduleActif("reservations") ? tr("Annuler un service ou le dossier") : tr("Annuler le dossier")),
          !droit.dossiers || !defaisable ? null : h("button", { class: "secondaire", type: "button", onclick: async () => (await (await import("./annuler-services.mjs")).defaire(defaisable, d.id)) }, tr("Défaire la dernière annulation")),
          !droit.supprimer ? null : h("button", { class: facturesParties.length ? "secondaire danger-texte" : "danger", type: "button", onclick: supprimerDossier }, tr("Supprimer le dossier"))
        )
      );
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
  const alertesTaxi = droit.finances && taxi ? alertesPaiementsDossier(d, r, null) : null;
  const racine = h(
    "div",
    { "data-titre": nomClient(client) },
    // Ouvert depuis À encaisser il y a moins de quelques minutes (retourEncaisser) : « À encaisser » y ramène, à la même hauteur et avec la sélection.
    retourVersEncaisser(d.id) ? h("a", { class: "retour", href: "#/encaisser" }, tr("À encaisser")) : h("a", { class: "retour", href: "#/dossiers" }, tr("Dossiers")),
    h(
      "div",
      { class: "entete" },
      h("div", null, h("h1", null, nomClient(client)), h("p", { class: "sous" }, excursions && rsDossier.length > 1 ? [d.ref, pluriel(rsDossier.filter((x) => x.statut !== "annule").length, N_("{n} service"), N_("{n} services"))].join(" · ") : sousTitreDossier(d), responsable, lienAgent), lienDossierLie(d)),
      h("div", { class: "entete-actions fiche-actions" }, pastille(r.statut), boutonDire, tel ? h("a", { class: "bouton secondaire seulement-bureau", href: `tel:${tel}` }, icone("telephone", 16), tr("Appeler")) : null, h("button", { class: "secondaire seulement-bureau", type: "button", onclick: ecrireWhatsApp }, icone("whatsapp", 16), tr("WhatsApp")), relancerSolde, boutonProposerExcursion({ dossier: d, classe: "secondaire" }), droit.dossiers && droit.docs && !excursions ? h("button", { class: "secondaire", type: "button", onclick: dupliquer }, tr("Dupliquer")) : null, droit.dossiers ? h("button", { class: "secondaire", type: "button", onclick: modifierDossier }, tr("Modifier le dossier")) : null)
    ),
    blocDemandesSite(d),
    resume,
    h(
      "section",
      null,
      h("h2", null, tr("Avancement")),
      taxi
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
            etape(envoisVouchers.complet, N_("Vouchers envoyés"), !vouchers.length ? tr("Les vouchers se préparent depuis les réservations du dossier.") : envoisVouchers.client || envoisVouchers.aRenvoyer ? [pluriel(envoisVouchers.total, N_("{c} sur {n} envoyé au client"), N_("{c} sur {n} envoyés au client"), { c: envoisVouchers.client }), aRenvoyerTexte(envoisVouchers)].filter(Boolean).join(" · ") : pluriel(vouchers.length, N_("{n} voucher à envoyer au client, rien n'est encore noté comme envoyé."), N_("{n} vouchers à envoyer au client, rien n'est encore noté comme envoyé.")), vouchers.length ? h("span", { class: "carte-actions" }, h("a", { class: "bouton secondaire petit", href: "#vouchers", onclick: (e) => { e.preventDefault(); document.getElementById("vouchers").scrollIntoView({ behavior: "smooth" }); } }, tr("Voir les vouchers")), droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirEnvois(vouchers, rafraichir) }, tr("Noter les envois")) : null) : null),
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
      )
    ),
    excursions && droit.finances
      ? h(
          "section",
          { id: "vouchers" },
          h("div", { class: "entete petit-entete" }, h("h2", null, taxi ? tr("Confirmation de réservation") : tr("Vouchers")), vouchers.length > 1 && window.matchMedia("(hover: hover)").matches ? h("button", { class: "secondaire petit", type: "button", onclick: () => imprimerTousLesVouchers(d.id) }, taxi ? tr("Toutes les confirmations de réservation en PDF") : tr("Tous les vouchers en PDF")) : null),
          vouchers.length
            ? h("ul", { class: "cartes" }, vouchers.map((x) => h("li", { class: "carte" }, h("div", { class: "carte-lien statique" }, h("span", { class: "carte-titre" }, x.reservation.libelle), h("span", { class: "carte-droite" }, h("strong", null, x.numero || numeroVoucher(d.ref, x.index))), h("span", { class: "carte-sous" }, `${estBookingConfirmation(x.reservation, x.type, reglages()) ? tr("Confirmation de réservation") : TITRES_VOUCHER[x.type] || "Voucher"} · ${x.reservation.date_service ? formatDate(x.reservation.date_service) : tr("date à fixer")}${x.reservation.heure_pickup ? ` · pickup ${x.reservation.heure_pickup}` : ""}`), h("span", { class: "carte-pied" }, h("span", null, taxi ? tr("Payé au chauffeur") : r.statut === "solde" ? tr("Payé") : r.recu > 0 ? tr("Partiellement payé") : r.statut === "sur_place" ? tr("À payer sur place") : tr("En attente du paiement")), x.envoi && x.envoi.modifie ? h("span", { class: "tag tag-alerte" }, tr("modifié depuis l'envoi")) : null, pastilleHotel(x), h("span", { class: "carte-actions" }, droit.dossiers ? h("button", { class: "secondaire petit", type: "button", onclick: () => { const fermer = modal(tr("Réservation et voucher"), formulaireReservation(x.reservation, () => (fermer(), rafraichir())), { brouillon: `reservation:${x.reservation.id}` }); } }, tr("Modifier")) : null, h("button", { class: x.envoi && x.envoi.le && !x.envoi.modifie ? "secondaire petit" : "principal petit", type: "button", onclick: () => envoyerVoucher(x) }, x.envoi && x.envoi.le ? tr("Renvoyer") : taxi ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher"))))))))
            : h("p", { class: "vide-court" }, tr("Un voucher par réservation (les frais de parc n'en ont pas). Créez d'abord les réservations ci-dessous.")),
          taxi ? h("p", { class: "aide" }, tr("La même confirmation se donne au client et au chauffeur. « Modifier » ouvre la course : lieu et heure de pickup, drop-off, passagers, bagages, prix.")) : h("details", { class: "aide-repli" }, h("summary", null, tr("Comment ça marche ?")), h("p", { class: "aide" }, tr("Le même voucher se donne au client et au prestataire. Les cases Paid, Deposit ou Pay on site suivent les paiements enregistrés sur la facture. « Modifier » ouvre la réservation avec les champs du voucher : chambre, drop-off, vol, bagages, type de tour ou de transfert, frais de parc, remarques.")))
        )
      : null,
    !droit.finances || taxi ? null : h(
      "section",
      null,
      h("h2", null, tr("Documents")),
      r.documents.length
        ? h(
            "table",
            { class: "tableau simple" },
            h("thead", null, h("tr", null, [tr("Document"), tr("Émis le"), tr("Envoyé le"), tr("Total"), ""].map((t, i) => h("th", { scope: "col", class: i === 3 ? "num" : null }, t)))),
            h("tbody", null, r.documents.filter((x) => x.type === "devis").map((x) => ligneDoc(x, N_("Devis"))), r.documents.filter((x) => x.type === "facture").map((x) => ligneDoc(x, N_("Facture"))), r.documents.filter((x) => x.type === "facture_locale").map((x) => ligneDoc(x, N_("Facture locale"))))
          )
        : h("p", { class: "vide-court" }, tr("Aucun document.")),
      facture && !locale && droit.docs && !excursions ? h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: creerLocale }, tr("Créer la facture locale"))) : null
    ),
    droit.finances && !taxi ? h("section", null, h("h2", null, tr("Paiements reçus")), alertesPaiementsDossier(d, r, actionsRemboursement), resteGardeBloc, tableauPaiements, solderEcart, droit.paiements ? [ouvrirFormPaiement, zonePaiement] : null) : null,
    // Ce qu'on doit aux partenaires pour ce dossier, et « Payer » sans ouvrir la fiche d'un service (Jérémy, 01.12.2026). Droit « nets ».
    moduleActif("reservations") ? sectionAPayerDossier(d) : null,
    // Taxi n'a pas de section des paiements : ses alertes (acompte réparti, à rembourser, trop-perçu) se montrent quand même. Relecture de la PR #360 : remontées juste après les services (voir plus bas).
    alertesTaxi,
    moduleActif("reservations") ? sectionReservationsDossier(d, facture || devis || null) : null,
    sectionTachesDossier(d.id),
    sectionPieces(d),
    h("section", null, h("h2", null, tr("Notes internes")), champ(tr("Visibles seulement ici, jamais sur les documents"), notes)),
    zoneAnnuler,
  );
  // Hiérarchie de la fiche : l'état et la prochaine étape d'abord, puis les services, les documents et les paiements ouverts,
  // le reste replié. Au téléphone, une barre collante porte les gestes principaux (envoyer, écrire au client, ajouter un service).
  const TITRE_SERVICES = tr("Services");
  const sectionDe = (nom) => [...racine.children].find((e) => e.tagName === "SECTION" && ((e.querySelector(":scope > h2, :scope > .petit-entete > h2") || {}).textContent === nom));
  const avancement = sectionDe(tr("Avancement"));
  const services = sectionDe(TITRE_SERVICES);
  if (services) services.id = "services";
  // Excursions et taxi : les services sont le cœur du dossier, juste après le résumé (audit mobile n° 10). Agence : après l'avancement, avant les vouchers.
  if (services && avancement) (excursions || taxi ? avancement.before(services) : avancement.after(services));
  if (alertesTaxi && services) services.after(alertesTaxi);
  const etapes = racine.querySelector(".etapes");
  if (etapes) resumerEtapes(etapes);
  plierSections(racine, { cle: d.id, ouverts: new Set([tr("Avancement"), TITRE_SERVICES, tr("Vouchers"), tr("Confirmation de réservation"), tr("Documents"), tr("Paiements reçus"), tr(TITRE_A_PAYER)]) });

  const gestes = [
    gesteSuivant ? h("button", { class: "principal", type: "button", title: gesteSuivant.long, onclick: gesteSuivant.faire }, gesteSuivant.court) : null,
    h("button", { class: "secondaire bouton-icone-seul", type: "button", onclick: ecrireWhatsApp, "aria-label": tr("Écrire au client sur WhatsApp"), title: tr("Écrire au client sur WhatsApp") }, icone("whatsapp", 20)),
    droit.dossiers && modeExcursions() && moduleActif("reservations") ? h("button", { class: "secondaire avec-icone", type: "button", onclick: () => ajouterServices(d, facture || devis || null, rafraichir), "aria-label": tr("Ajouter un service"), title: tr("Ajouter un service") }, icone("ajouter", 18), tr("Service")) : null,
  ].filter(Boolean);
  if (gestes.length) {
    const barre = barreAction(...gestes);
    barre.classList.add("seulement-mobile", "barre-dossier");
    racine.append(barre);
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
      const champ = (/[?&]modifier=(prix|prestataire|net|date)(&|$)/.exec(location.hash) || [])[1];
      const service = champ && peut("dossiers.ecrire") && etat.db.reservations.find((x) => x.id === vise[1]);
      if (service) ouvrirModification(service, () => revenirALaCompta() || rafraichir(), champ);
    })), 0);
  // « Noter un paiement » depuis l'écran WhatsApp (preuve de paiement envoyée par le client) : « #/dossier/<id>?paiement=1 » ouvre la section
  // des paiements et met le curseur sur le montant, déjà prérempli avec ce qui reste à payer. Après le placement du défilement par app.mjs.
  if (/[?&]paiement=1(&|$)/.test(location.hash) && droit.paiements)
    setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!formPaiement.isConnected) return;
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
