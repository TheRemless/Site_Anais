// Réservations auprès des partenaires : liste, formulaire, section d'un dossier, messages.
import { coordonnees } from "../variables-agence-calc.mjs";
import { messageRefus } from "../refus-paiement.mjs";
import { etat, dossiersAnnules, netPrestation, peut, inserer, modifier, modifierProtege, supprimer, naviguer, nomClient, nomPartenaire, partenaireDe, privePartenaire, netReservation, enregistrerLie, avecNetsGroupes, chargerDossier, chargerDocumentsDe, dossierCharge, reglages, reglagesDe, entitesAccessibles, entiteActive, modeExcursions, modeTaxi } from "../etat.mjs";
import { reservationsVides } from "../libelles-modele.mjs";
import { blocZonesPickup } from "./pickup-zones.mjs";
import { blocChampsPropres, definitionsConnues, chargerChamps } from "./champs.mjs";
import { TRANCHE, boutonPlus } from "./plus.mjs";
import { actives, texteValeur, champsACopier } from "../champs-calc.mjs";
import { genresService, genresProposes, genreDeService, champVisible, champRequis, manquantsDuGenre, texteChampsVoucher } from "../genres-service-calc.mjs";
import { champsVoucher, champsCourts, champsLongs, ERREURS_TRAJET } from "./champs-voucher.mjs";
import { estRetourDepart, resumeTrajet, libelleSelonTrajet } from "../trajet-calc.mjs";
import { heureAPoser } from "../pickup-calc.mjs";
import { h, champ, modal, confirmer, toast, num, saisie, erreurChamp, focusPremiereErreur, icone, entreeMontant } from "../ui.mjs";
import { formatMontant, formatNombre, formatDate, aujourdhui, totaux, modeReglement, SUR_PLACE } from "../calc.mjs";
import { MODELES_VOUCHER, SANS_VOUCHER, modeleChoisi, typeVoucherDeduit, typeTransfert, valeursFigees } from "../operations-calc.mjs";
import { lignesRattachees } from "../fusion-partenaires-calc.mjs";
import { SIEGES_MAX } from "../creation-voucher-calc.mjs";
import { siegesLus, siegesTotal, siegesChoisis, detailsAvecSieges, siegesAChoisir } from "../sieges-calc.mjs";
import { commissionDuPartenaire } from "../demarrage-calc.mjs";
import { STATUTS_RESERVATION, statutReservation, reservationsDepuisDocument, rattachementsDepuisDocument, rolesDuService, variablesMessage, personnesTexte, dateTexte, typeVoucher, champsVoucherDe, bebesDemandes, TITRES_VOUCHER, datesDepuisReservations, descriptionService, ecartReservation, contenuSansReservation, contenuAvecSurPlace, contenuAvecReservation, contenuAvecServiceDuplique, hotelEtChambre, attenduDepuisFacture, modeParDefaut, commissionPrevue as commissionPrevue_, lieuParDefaut, notePasseport, alerteAvantVeille, dateFinService, locationEnCours, cleMessageReservation, langueClient, optionsDuService, texteOptionService } from "../operations-calc.mjs";
import { personnesSelonDossier, personnesPourService } from "../dossier-gestes-calc.mjs";
import { venteDuTarif, prestationEnfantSeparee } from "../demande-base.mjs";
import { tarifAu, aDesVariantes, netAu } from "../prix-calc.mjs";
import { agesDuTarif, texteAges, mentionDuJour, aDesPeriodes } from "../tarif-infos-calc.mjs";
import { demanderArbitrage } from "./conflit.mjs";
import { CONTENU_DEFAUT, messagesDefautPour } from "../defauts.mjs";
import { vide, barreFiltres, lienDossier } from "./commun.mjs";
import { ouvrirMessage } from "./messages.mjs";
import { prix, voitNets } from "./prix.mjs";
import { tr, N_, pluriel, langueActive, localeActive } from "../i18n.mjs";
import { commissionsPartenaire, libelleClient, libelleUnite, quantiteParDefaut, prixVenteFige, estPrestationOption } from "../partenaires-calc.mjs";
import { prestataires } from "../apporteurs-calc.mjs";
import { puceMode, regleCommissionDe } from "./mode-reglement.mjs";
import { champsNetsChanges } from "../nets-reservation-calc.mjs";
// Le montant compris et les phrases de refus se chargent à l'ouverture du formulaire : le premier écran n'a pas de place pour eux.
const champMontant = () => import("./champ-montant.mjs");
import { lireMontant, erreurDatePaiement } from "../montant-calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { rattacherCourseTaxi, lieeFacture, texteEcart, suivreFacture, suitesDocuments, appliquerChangements, synchroniserDatesDossier, raisonsNonAlignees } from "./suivi-facture.mjs";
import { valeurDesLignes, valeurSansLigne, quantiteIncertaine } from "../redatage-calc.mjs";
export { synchroniserDatesDossier };
import { ouvrirFeuilleDuJour } from "./feuille-jour.mjs";
import { gestesPrestataire } from "./prestataire.mjs";
import { vouchersDuDossier } from "./voucher.mjs";
import { envoyerVoucher } from "./voucher-envoi.mjs";
import { gestePrincipal, entreesMenu, groupesMenu, comparaisonEnregistrement } from "../carte-reservation-calc.mjs";
import { commissionARecalculer, recalculerUneCommission, ecartCommissionRecue } from "./recalcul-commission.mjs";
import { saisieRapideNet } from "./saisie-net.mjs";
import { texteCorrection } from "../encaisser-calc.mjs";
import { oublierPartiel } from "../encaisser-calc.mjs";
import { blocOptionsReservation } from "./options-reservation.mjs";
import { statutRenomme } from "../ecrans-calc.mjs";
import { appliquerFormulaire } from "./ecrans-formulaires.mjs";
import { champsFournis } from "../ecrans-formulaires-calc.mjs";
import { extrasChoisis } from "../ecrans-listes-calc.mjs";
import { contexteListes, cleListe, barreVues, vueSelonAdresse, quandChampsPrets, texteCourt } from "./ecrans-listes.mjs";

const nomStatutResa = (code) => statutRenomme("reservation", code) || (STATUTS_RESERVATION[code] ? tr(STATUTS_RESERVATION[code]) : code);
export const pastilleReservation = (code) => h("span", { class: `statut r-${code}` }, h("span", { class: "point", "aria-hidden": "true" }), nomStatutResa(code));
const dossierDe = (r) => etat.db.dossiers.find((d) => d.id === r.dossier_id) || null;
const clientDe = (r) => { const d = dossierDe(r); return d ? etat.db.clients.find((c) => c.id === d.client_id) || null : null; };
const entreprise = () => ({ ...coordonnees(reglages()), nom: reglages().emetteur.nom || entiteActive().nom, telephone: reglages().emetteur.telephone || "", lien_avis: (reglages().emetteur.lien_avis || "").trim(), devise: reglages().devise || "" });

// `surEnvoi` : appelée quand le message part (WhatsApp ouvert) ou est copié, par exemple pour noter que l'avis a été demandé.
export function messageClient(r, cle = "confirmation", { surEnvoi = null } = {}) {
  const c = clientDe(r) || {};
  // Taxi n'a pas de message météo : le message d'envoi de la confirmation est proposé à la place. Le rappel de la veille existe depuis le
  // point du soir (modèle par défaut taxi-rappel-en) : même modèle des deux côtés.
  if (modeTaxi() && cle !== "avis" && ![...(reglages().messages || []), ...messagesDefautPour(reglages())].some((m) => m.cle === cle)) cle = "confirmation";
  // Les clients de Secret et de Taxi reçoivent tout en anglais (d'après le mode de l'entreprise) : le message est proposé en anglais aussi.
  const langue = langueClient(reglages());
  // Trajet vers ou depuis une destination à passeport (réglages) : la confirmation et le rappel portent la note du passeport et du check-in (en anglais, comme les vouchers).
  const trajet = r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) : null;
  const suite = langue === "en" && (cle === "confirmation" || cle === "rappel") ? notePasseport({ de: trajet && trajet.de, vers: trajet && trajet.vers, libelle: r.libelle, partenaire: partenaireDe(r.partenaire_id), destinations: reglages().destinations_passeport }) : "";
  ouvrirMessage({ titre: tr("Message à {nomClient}", { nomClient: nomClient(c) }), pour: "client", cle, langue, telephone: c.telephone || "", surEnvoi, suite, vars: variablesMessage({ reservation: r, client: c, dossier: dossierDe(r) || {}, partenaire: partenaireDe(r.partenaire_id) || {}, entreprise: entreprise(), langue }) });
}

// Le service a eu lieu : il sort des retards et des à confirmer (confirmée, avec la date de ce constat).
// Changer le statut d'une réservation d'un geste, sans ouvrir le formulaire complet.
// Annuler un service : une seule fenêtre (services au choix, motif, lignes de la facture, nouveau total avant de valider), chargée à la demande. Rend true quand elle s'ouvre.
async function annulerService(r, apres) {
  try {
    return !!(await (await import("./annuler-services.mjs")).ouvrirAnnulation({ dossierId: r.dossier_id, cible: r.id, apres }));
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
}

// Rétablir un service annulé : la même fenêtre, avec ce service déjà coché (ses lignes reviennent sur la facture).
async function retablirService(r, apres) {
  try {
    return !!(await (await import("./annuler-services.mjs")).ouvrirRetablissement({ dossierId: r.dossier_id, cible: r.id, apres }));
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
}

// Change le statut d'une réservation. Annuler passe par le parcours complet (facture, prestataire). Renvoie true si c'est fait.
async function appliquerStatut(r, valeur, apres) {
  if (valeur === statutReservation(r.statut)) return true;
  if (valeur === "annule") return annulerService(r, apres);
  // Un service annulé qui reprend passe par « Rétablir » : sans cela ses lignes restaient hors de la facture.
  if (statutReservation(r.statut) === "annule") return retablirService(r, apres);
  try {
    await modifier("reservations", r.id, { statut: valeur });
    apres();
    return true;
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
}

// Feuille de choix du statut : la réservation suit d'habitude le geste principal de sa carte, ce choix sert aux corrections.
function choisirStatut(r, apres) {
  const fermer = modal(
    tr("Statut de la réservation « {libelle} »", { libelle: r.libelle }),
    h(
      "div",
      { class: "modal-corps menu-gestes" },
      Object.entries(STATUTS_RESERVATION).map(([v, l]) =>
        h("button", { class: `secondaire menu-geste${v === statutReservation(r.statut) ? " courant" : ""}`, type: "button", "aria-current": v === statutReservation(r.statut) ? "true" : "false", onclick: () => (fermer(), appliquerStatut(r, v, apres)) }, pastilleReservation(v))
      )
    ),
    { feuille: true, protege: false }
  );
}

// Fenêtre de modification complète de la réservation.
// `champ` : ce qui manque au service, demandé par un autre écran. Le curseur s'y pose.
const CHAMPS_VISES = { prix: "r-vente", prestataire: "r-part", net: "r-net", date: "r-date", commission: "r-com" };
export function ouvrirModification(r, apres, champ = null) {
  const fermer = modal(tr("Réservation"), formulaireReservation(r, () => (fermer(), apres())), { brouillon: `reservation:${r.id}` });
  const vise = champ && document.getElementById(CHAMPS_VISES[champ]);
  if (!vise) return;
  const replie = vise.closest("details");
  if (replie) replie.open = true;
  vise.focus();
  vise.scrollIntoView({ block: "center" });
}

// Menu « … » d'une carte : les gestes qui ne sont pas le geste principal.
function ouvrirMenu(r, entrees) {
  const bouton = ([libelle, fait]) => h("button", { class: "secondaire menu-geste", type: "button", onclick: () => (fermer(), fait()) }, libelle);
  const fermer = modal(
    r.libelle,
    h(
      "div",
      { class: "modal-corps menu-gestes" },
      // `entrees` : un objet indexé par clé de geste (une liste ouvrirait un menu vide, relecture de la PR 361).
      groupesMenu(Object.keys(entrees)).map(([titre, cles]) => {
        const liste = cles.map((k) => bouton(entrees[k]));
        return titre ? h("div", { class: "menu-groupe", role: "group", "aria-label": tr(titre) }, h("p", { class: "menu-groupe-titre", "aria-hidden": "true" }, tr(titre)), liste) : liste;
      })
    ),
    { feuille: true, protege: false }
  );
}

// L'autre sens : la facture reprend de la réservation la date, les personnes, le mode de règlement, le libellé, le partenaire, le tarif
// et, quand ils diffèrent, le prix (16.11.2026).
async function alignerFacture(r, ecart, apres) {
  const a = ecart.attendu;
  const differe = (cle) => ecart.champs.some((c) => c.cle === cle);
  const service = { ...(differe("libelle") ? { libelle: r.libelle } : {}), ...(differe("partenaire_id") ? { partenaire_id: r.partenaire_id || null } : {}), ...((r.prestation_id || null) !== a.prestation_id || (r.trajet_id || null) !== a.trajet_id ? { prestation_id: r.prestation_id || null, trajet_id: r.trajet_id || null } : {}), ...(differe("montant_vente") && r.montant_vente !== null && r.montant_vente !== undefined ? { montant_vente: r.montant_vente } : {}) };
  try {
    const valeurs = {};
    // Le montant vendu suit la facture s'il la suivait déjà (une ligne enfant ajoutée change le total du service).
    const montantSuit = !("montant_vente" in service) && Math.round((Number(r.montant_vente) || 0) * 100) === Math.round((Number(a.montant_vente) || 0) * 100);
    const suivi = await suivreFacture(r, valeurs, { avant: { date_service: a.date_service, personnes: a.personnes }, apres: { date_service: r.date_service, personnes: r.personnes }, mode: !!r.paye_sur_place !== a.paye_sur_place ? { surPlace: !!r.paye_sur_place } : null, service, montantSuit });
    if (!suivi) return;
    await appliquerChangements(suivi.changements);
    // Une ligne enfant ajoutée à la facture devient une ligne de la réservation, et son prix entre dans le montant vendu.
    const patch = { ...(valeurs.details ? { details: valeurs.details } : {}), ...(suivi.montantVente !== null ? { montant_vente: suivi.montantVente } : {}) };
    if (Object.keys(patch).length) await modifier("reservations", r.id, patch);
    // « Facture alignée » seulement si tout a suivi : sinon, ce qui reste et pourquoi (23.11.2026, un prix resté à 2 850 sans un mot).
    const non = raisonsNonAlignees({ nonAlignes: suivi.nonAlignes, reste: suivi.resteFacture, lignes: suivi.lignesService, raisonEnfant: suivi.raisonEnfant });
    if (non.ecarts.length || non.raisons.length) nonAligne(non, { partiel: suivi.factureChangee, documentId: suivi.documentId });
    else toast(tr("Facture alignée sur la réservation."));
    apres();
  } catch (err) {
    toast(tr("Alignement impossible : {message}", { message: err.message }), true);
  }
}

// Fenêtre « ce qui n'a pas suivi » : les écarts qui restent, pourquoi, et un lien vers la facture pour les corriger.
function nonAligne({ ecarts, raisons }, { partiel, documentId }) {
  const fermer = modal(
    partiel ? tr("Facture alignée en partie") : tr("La facture n'a pas changé"),
    h(
      "div",
      { class: "modal-corps", role: "alert" },
      h("p", null, partiel ? tr("Ces points restent différents entre la réservation et la facture.") : tr("Rien n'a pu être reporté sur la facture. Ces points restent différents.")),
      ecarts.length ? h("ul", null, ecarts.map((x) => h("li", null, x))) : null,
      raisons.map((x) => h("p", null, x)),
      h("div", { class: "actions colonne" }, documentId && peut("documents.ecrire") ? h("button", { class: "principal", type: "button", onclick: () => (fermer(), naviguer(`#/doc/${documentId}`)) }, tr("Ouvrir la facture")) : null, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Fermer")))
    ),
    { protege: false }
  );
}

// Remet la réservation d'après les lignes de la facture : date, adultes et enfants (les bébés restent), montant vendu.
async function aligner(r, ecart, apres) {
  const a = ecart.attendu;
  try {
    await modifier("reservations", r.id, { date_service: a.date_service, personnes: { ...(r.personnes || {}), adultes: a.personnes.adultes, enfants: a.personnes.enfants }, ...(a.montant_vente === null ? {} : { montant_vente: a.montant_vente }), paye_sur_place: a.paye_sur_place, ...(a.libelle ? { libelle: a.libelle } : {}), ...(a.partenaire_id !== undefined ? { partenaire_id: a.partenaire_id } : {}), ...(a.jours ? { details: { ...(r.details || {}), jours: a.jours } } : {}) });
    await synchroniserDatesDossier(r.dossier_id);
    toast(tr("Réservation alignée sur la facture."));
    apres();
  } catch (err) {
    toast(tr("Alignement impossible : {message}", { message: err.message }), true);
  }
}

export function carteReservation(r, { avecDossier = true, apres = () => {}, ecart = null, jourEnTitre = false, ajouts = null } = {}) {
  const c = clientDe(r);
  const d = dossierDe(r);
  const n = voitNets() ? netReservation(r) : null;
  const ecrit = peut("dossiers.ecrire");
  const e = ecart && r.statut !== "annule" ? ecart(r) : null;
  const cc = r.statut !== "annule" && r.paye_sur_place ? commissionARecalculer(r) : null;
  const er = r.statut !== "annule" && r.paye_sur_place ? ecartCommissionRecue(r) : null;
  // Partenaire payé d'avance (case de sa fiche) : à reverser au prestataire avant la veille du départ, sauf départ d'un lieu exclu sur la fiche.
  const trajetBateau = r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) : null;
  const enCours = r.statut !== "annule" && locationEnCours(r, jourLocal());
  const avantVeille = alerteAvantVeille(r, { partenaire: partenaireDe(r.partenaire_id), trajet: trajetBateau, paye: !!(n && n.net_prevu !== null && n.net_prevu !== undefined && Number(n.net_paye || 0) >= Number(n.net_prevu)) });
  // Un seul geste principal par carte (l'étape suivante) ; le reste est dans le menu « … ».
  const gestes = ecrit ? gestesPrestataire(r, { apres }) : { faire: {} };
  // Le geste « Envoyer le voucher » n'existe qu'en excursions et en taxi : ZTP n'a pas de voucher.
  const vx = modeExcursions() && r.statut !== "annule" ? vouchersDuDossier(r.dossier_id).find((x) => x.reservation.id === r.id) || null : null;
  const voucherEnvoye = !!(vx && r.details && r.details.envois && r.details.envois.client);
  // Modifié depuis l'envoi (audit n° 24) : un bandeau le dit, et « Renvoyer » devient le geste principal.
  const voucherModifie = !!(vx && vx.envoi && vx.envoi.modifie);
  const ctx = { statut: r.statut, ecrit, aPartenaire: !!r.partenaire_id, aClient: !!c, voucher: vx ? { envoye: voucherEnvoye, modifie: voucherModifie } : null, liee: modeExcursions() && lieeFacture(r) };
  const GESTES = {
    changer: [tr("Changer le jour, l'heure ou les personnes"), gestes.faire.changer],
    rappel: [tr("Rappels avant le départ"), () => naviguer(`#/reservation/${r.id}`)],
    message_client: [tr("Message client"), () => messageClient(r, cleMessageReservation(r, jourLocal()))],
    modifier: [tr("Modifier"), () => ouvrirModification(r, apres)],
    dupliquer: [tr("Dupliquer"), () => dupliquerService(r, apres)],
    // Taxi : la Booking confirmation (D12).
    voucher: [modeTaxi() ? (voucherEnvoye ? tr("Renvoyer la confirmation de réservation") : tr("Envoyer la confirmation de réservation")) : voucherEnvoye ? tr("Renvoyer le voucher") : tr("Envoyer le voucher"), () => vx && envoyerVoucher(vx)],
    annuler: [tr("Annuler le service"), () => annulerService(r, apres)],
    retablir: [tr("Rétablir le service"), () => retablirService(r, apres)],
    statut: [tr("Changer le statut"), () => choisirStatut(r, apres)],
  };
  const principal = gestePrincipal(ctx);
  const menu = entreesMenu(ctx);
  const boutonMenu = menu.length ? h("button", { class: principal ? "secondaire bouton-menu" : "secondaire bouton-menu carte-menu-haut", type: "button", "aria-haspopup": "dialog", "aria-label": tr("Plus d'actions : {libelle}", { libelle: r.libelle }), title: tr("Plus d'actions"), onclick: () => ouvrirMenu(r, Object.fromEntries(menu.map((k) => [k, GESTES[k]]))) }, icone("ellipsis", 22)) : null;
  // Sans geste principal (frais de parc par exemple), le « … » monte sur la ligne du titre plutôt que de rester seul en bas de la carte (relecture de la PR #360).
  const barre = principal
    ? h(
        "div",
        { class: "carte-barre" },
        // Dans la fiche dossier, l'étape suivante est déjà le bouton principal de la barre : la carte garde un geste secondaire (audit mobile n° 10).
        h("button", { class: avecDossier ? "principal" : "secondaire", type: "button", onclick: GESTES[principal][1] }, GESTES[principal][0]),
        boutonMenu
      )
    : null;
  // Ce que la carte dit sous le service (options, note, motif d'annulation, location en cours, écart avec la facture, voucher modifié, à payer
  // avant la veille, commission) : le même dans la liste des réservations et dans la fiche du dossier.
  // Ce que le genre du service demande et qui manque encore : écrit dès que les champs sont lus.
  let manque = null;
  if (r.statut !== "annule" && genresService(reglages()).length) {
    manque = h("div", { class: "ecart-facture", role: "status", hidden: true });
    manquantsDuService(r).then((l) => {
      if (!l.length) return;
      manque.textContent = tr("À compléter : {champs}.", { champs: l.map((d) => d.libelle).join(", ") });
      manque.hidden = false;
    }, () => {});
  }
  const alertes = [
    manque,
    // Les options du service (Koh Ha extension…) : leur nom, le nombre et le prix client, jamais le net.
    ...optionsDuService(r, etat.db.documents, (id) => etat.db.prestations.find((x) => x.id === id) || null).map((o) => h("span", { class: "carte-sous carte-option" }, texteOptionService(o, (n) => formatMontant(n, o.devise || reglages().devise || ""), tr("offert")))),
    r.notes ? h("span", { class: "carte-sous" }, r.notes) : null,
    // Annulé : le motif noté à l'annulation (fenêtre « Annuler »).
    r.statut === "annule" && r.details && r.details.annule_motif ? h("span", { class: "carte-sous carte-annule" }, tr("Annulé : {motif}", { motif: r.details.annule_motif })) : null,
    // Une location commencée et pas encore rendue : ni en retard ni à confirmer, l'avis et la commission attendent le retour.
    enCours ? h("div", { class: "etat-en-cours", role: "status" }, dateFinService(r) === jourLocal() ? tr("Location en cours, retour aujourd'hui") : tr("Location en cours jusqu'au {date}", { date: formatDate(dateFinService(r)) })) : null,
    !e
      ? null
      : e.retiree
        ? h("div", { class: "ecart-facture", role: "status" }, tr("La ligne de cette réservation a été retirée du document."))
        : avecDossier
          ? h("div", { class: "ecart-facture", role: "status" }, h("ul", null, e.champs.map((c) => h("li", null, texteEcart(c, ((etat.db.documents.find((x) => x.dossier_id === r.dossier_id && x.type === "facture") || {}).contenu || {}).devise || reglages().devise || "")))), ecrit ? h("div", { class: "actions gauche" }, h("button", { class: "secondaire petit", type: "button", onclick: () => aligner(r, e, apres) }, tr("Aligner sur la facture")), peut("documents.ecrire") && e.champs.length ? h("button", { class: "secondaire petit", type: "button", onclick: () => alignerFacture(r, e, apres) }, tr("Mettre la facture comme la réservation")) : null) : null)
          // Dans la fiche du dossier (maquette D) : une ligne « Différent de la facture · Voir », le détail et les deux gestes dedans.
          : h("details", { class: "ecart-facture svc-ecart" }, h("summary", null, h("span", null, tr("Différent de la facture")), h("span", { class: "svc-ecart-voir" }, tr("Voir"))), h("ul", null, e.champs.map((c) => h("li", null, texteEcart(c, ((etat.db.documents.find((x) => x.dossier_id === r.dossier_id && x.type === "facture") || {}).contenu || {}).devise || reglages().devise || "")))), ecrit ? h("div", { class: "actions gauche" }, h("button", { class: "secondaire petit", type: "button", onclick: () => aligner(r, e, apres) }, tr("Aligner sur la facture")), peut("documents.ecrire") && e.champs.length ? h("button", { class: "secondaire petit", type: "button", onclick: () => alignerFacture(r, e, apres) }, tr("Mettre la facture comme la réservation")) : null) : null),
    voucherModifie ? h("div", { class: "ecart-facture", role: "status" }, modeTaxi() ? tr("Confirmation de réservation modifiée depuis l'envoi du {date} : renvoyez-la au client.", { date: formatDate(vx.envoi.le) }) : tr("Voucher modifié depuis l'envoi du {date} : renvoyez-le au client.", { date: formatDate(vx.envoi.le) })) : null,
    avantVeille ? h("div", { class: "ecart-facture", role: "status" }, tr("À payer au prestataire avant le {date} (la veille du départ) : {partenaire} peut annuler si ce n'est pas payé.", { date: formatDate(avantVeille.avant), partenaire: nomPartenaire(r.partenaire_id) })) : null,
    er ? h("div", { class: "ecart-facture", role: "status" }, tr("Commission reçue {recue} (prévue {prevue}), mais la règle du partenaire donne {attendue}. Les montants reçus ne sont pas modifiés : vérifiez le net du tarif ou la règle.", { recue: prix(er.recue === null ? er.prevue : er.recue), prevue: prix(er.prevue), attendue: prix(er.attendue) })) : null,
    n && n.commission_corrigee_le ? h("p", { class: "carte-sous mention-correction" }, texteCorrection(n, prix)) : null,
    cc ? h("div", { class: "recalcul-commission", role: "status" }, h("span", null, cc.avant === null ? tr("Commission prévue : aucune. La règle du partenaire donne {apres}.", { apres: prix(cc.apres) }) : tr("Commission prévue : {avant}. La règle du partenaire donne {apres}.", { avant: prix(cc.avant), apres: prix(cc.apres) })), h("button", { class: "secondaire petit", type: "button", onclick: () => recalculerUneCommission(r, apres) }, tr("Recalculer la commission"))) : null,
    // Net ou commission manquants : un champ et Enregistrer, sans ouvrir la fiche (17.11.2026). Quand la règle du partenaire donne la commission,
    // « Recalculer la commission » ci-dessus suffit. Seulement dans le dossier : l'agenda et la liste des réservations restent des listes de travail.
    cc || avecDossier ? null : saisieRapideNet(r, { apres }),
  ].filter(Boolean);
  const carte = h(
    "div",
    { class: !principal && boutonMenu ? "carte-lien statique menu-en-haut" : "carte-lien statique" },
    h("span", { class: "carte-titre" }, avecDossier ? lienDossier(r.libelle, r.dossier_id) : r.libelle),
    // Groupée sous le titre de son jour, la carte ne répète pas la date (audit mobile n° 19).
    h("span", { class: "carte-droite" }, jourEnTitre ? null : h("strong", null, r.date_service ? formatDate(r.date_service) : tr("Date à fixer")), r.heure_pickup ? h("span", null, tr("à {heure_pickup}", { heure_pickup: r.heure_pickup })) : null),
    principal ? null : boutonMenu,
    h("span", { class: "carte-sous" }, [avecDossier && c ? nomClient(c) : "", nomPartenaire(r.partenaire_id), personnesTexte(r.personnes, langueActive()), r.lieu_pickup, resumeTrajet(r)].filter(Boolean).join(" · ")),
    ajouts ? ajouts(r) : null,
    ...alertes,
    h(
      "span",
      { class: "carte-pied" },
      h("span", null, r.statut === "annule" ? pastilleReservation("annule") : null, r.reference_partenaire ? h("span", { class: "tag" }, r.reference_partenaire) : null, r.paye_sur_place ? h("span", { class: "tag" }, tr("Sur place")) : null, !r.paye_sur_place && n && n.net_prevu != null ? h("span", { class: "tag" }, n.net_paye != null ? tr("net {prix}, payé", { prix: prix(n.net_prevu) }) : tr("net {prix}", { prix: prix(n.net_prevu) })) : null, voucherEnvoye ? h("span", { class: "tag" }, tr("Voucher envoyé")) : null, vx && r.details && r.details.prevenu_hotel ? apresLazy((m) => m.pastilleDeListe(r, voucherModifie)) : null, avecDossier && d ? h("a", { class: "tag", href: `#/dossier/${d.id}` }, d.ref) : null)
    ),
    barre
  );
  if (avecDossier) return carte;
  // Dans la fiche d'un dossier (refonte fidèle à la maquette, 07.12.2026) : une ligne par service. Le jour et l'heure en gras, le prix à droite
  // avec le net ou la commission pour qui voit les nets, le titre souligné qui ouvre les gestes du service (modifier, changer le jour, annuler…),
  // les personnes et le lieu, le prestataire et le règlement, puis l'état du voucher, qui est lui-même le geste. Les alertes de la carte restent dessous.
  const annule = statutReservation(r.statut) === "annule";
  const fait = !!r.date_service && dateFinService(r) < jourLocal();
  const netPrevu = voitNets() && n && n.net_prevu !== null && n.net_prevu !== undefined ? n.net_prevu : null;
  const comPrevue = voitNets() && n && n.commission_prevue !== null && n.commission_prevue !== undefined ? n.commission_prevue : null;
  const vente = r.montant_vente !== null && r.montant_vente !== undefined && Number(r.montant_vente) > 0 && peut("finances.voir") ? r.montant_vente : null;
  const menuGestes = Object.fromEntries(menu.map((k) => [k, GESTES[k]]));
  const libelleConf = (envoye, aRenvoyer) => (modeTaxi() ? (aRenvoyer ? tr("Confirmation à renvoyer") : envoye ? tr("Confirmation envoyée") : tr("Confirmation à envoyer")) : aRenvoyer ? tr("Voucher à renvoyer") : envoye ? tr("Voucher envoyé") : tr("Voucher à envoyer"));
  // L'état du voucher en couleur (à envoyer, envoyé, non envoyé, annulé) et, tant qu'il est à envoyer, le bouton qui l'envoie.
  // Le bouton d'envoi reste là tant que le voucher est dû, même sans date ou une fois le service passé : le menu du titre ne le porte pas
  // (c'est le geste principal de la carte, retiré du menu par entreesMenu).
  const du = !!vx && !annule && (!voucherEnvoye || voucherModifie);
  const boutonEnvoi = du && ecrit ? h("button", { class: "secondaire petit svc-envoyer", type: "button", onclick: () => envoyerVoucher(vx) }, voucherModifie ? (modeTaxi() ? tr("Renvoyer la confirmation de réservation") : tr("Renvoyer le voucher")) : modeTaxi() ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher")) : null;
  const etatVoucher = annule
    ? h("span", { class: "svc-etat-t alerte" }, statutRenomme("reservation", "annule") || tr("Annulé"))
    : !vx
      ? null
      : !r.date_service
        ? [h("span", { class: "svc-etat-t attention" }, tr("Date à fixer")), boutonEnvoi]
        : fait
          ? [h("span", { class: "svc-etat-t doux" }, voucherEnvoye && !voucherModifie ? libelleConf(true, false) : modeTaxi() ? tr("Confirmation non envoyée") : tr("Voucher non envoyé")), boutonEnvoi]
          : voucherEnvoye && !voucherModifie
            ? h("span", { class: "svc-etat-t ok" }, libelleConf(true, false))
            : [h("span", { class: "svc-etat-t attention" }, libelleConf(false, voucherModifie)), boutonEnvoi];
  // Sans voucher (agence) : le geste principal de la carte, en petit, à la place de l'état.
  const geste = !vx && principal && !annule ? h("button", { class: "secondaire petit", type: "button", onclick: GESTES[principal][1] }, GESTES[principal][0]) : null;
  const reglement = modeExcursions() && !modeTaxi() ? (r.paye_sur_place ? tr("paiement sur place") : tr("payé chez nous")) : "";
  return h(
    "div",
    { class: `svc${annule ? " annulee" : ""}${fait ? " passe" : ""}` },
    h("span", { class: "svc-quand" }, h("strong", null, r.date_service ? jourRelatif(r.date_service) : h("span", { class: "attention" }, tr("Date à fixer"))), r.heure_pickup ? h("small", { class: "num" }, String(r.heure_pickup).slice(0, 5)) : null),
    h(
      "span",
      { class: "svc-prix num" },
      vente !== null ? h("strong", null, formatNombre(vente)) : null,
      vente !== null && r.paye_sur_place && !modeTaxi() ? h("small", null, tr("sur place")) : null,
      netPrevu !== null && !r.paye_sur_place ? h("small", { class: "svc-net" }, n.net_paye != null ? tr("net {montant}, payé", { montant: formatNombre(netPrevu) }) : tr("net {montant}", { montant: formatNombre(netPrevu) })) : null,
      comPrevue !== null && r.paye_sur_place ? h("small", { class: "svc-net" }, tr("commission {montant}", { montant: formatNombre(comPrevue) })) : null
    ),
    h(
      "span",
      { class: "svc-corps" },
      menu.length
        ? h("button", { class: "svc-titre", type: "button", "aria-haspopup": "dialog", "aria-label": tr("Plus d'actions : {libelle}", { libelle: r.libelle }), title: tr("Modifier ou annuler ce service"), onclick: () => ouvrirMenu(r, menuGestes) }, r.libelle)
        : h("span", { class: "svc-titre statique" }, r.libelle),
      h("small", { class: "svc-lieux" }, [personnesTexte(r.personnes, langueActive()), r.lieu_pickup, resumeTrajet(r)].filter(Boolean).join(" · ") || null),
      h("small", { class: "svc-qui" }, [nomPartenaire(r.partenaire_id), reglement].filter(Boolean).join(", "), r.reference_partenaire ? h("span", { class: "tag" }, r.reference_partenaire) : null),
      vx && r.details && r.details.prevenu_hotel ? apresLazy((m) => m.pastilleDeListe(r, voucherModifie)) : null,
      alertes.length ? h("span", { class: "svc-alertes" }, alertes) : null
    ),
    h("span", { class: "svc-etat" }, etatVoucher, geste)
  );
}


// D19 : « Prévenu par l'hôtel, à confirmer » à côté du voucher d'un client sans numéro tant qu'il n'est pas parti (la note n'est pas un envoi : l'alerte reste), chargé à la demande.
const apresLazy = (f) => {
  const zone = h("span", null);
  import("./voucher-envoi-blocage.mjs").then((m) => zone.append(f(m)));
  return zone;
};

// Dupliquer un service : une fenêtre demande le jour du double, puis ses lignes sont copiées sur la facture (ou le devis qui les porte) avec ce jour, et sa
// réservation est une copie de l'originale (même prestataire, pickup, net et commission prévus), avec les personnes et le prix que portent
// les lignes copiées : la facture et la réservation du double sont d'accord dès le départ.
export async function dupliquerService(r, apres) {
  await chargerDossier(r.dossier_id);
  const ids = new Set([r.ligne_id, ...((r.details && r.details.lignes_ids) || [])].filter(Boolean));
  const doc = [...etat.db.documents.filter((x) => x.dossier_id === r.dossier_id)].sort((a, b) => (a.type === "facture" ? 0 : 1) - (b.type === "facture" ? 0 : 1)).find((x) => (x.contenu.lignes || []).some((l) => ids.has(l.id)));
  if (!doc) return toast(tr("Ce service ne figure sur aucun document : utilisez « Réservation à la main »."), true);
  if (!peut("documents.ecrire")) return toast(tr("Ce service figure sur la facture, et votre rôle ne permet pas de la modifier."), true);
  const jour = h("input", { id: "dup-jour", type: "date", value: r.date_service || "" });
  const faire = async () => {
    const copie = contenuAvecServiceDuplique(doc.contenu, r);
    if (!copie) return toast(tr("Ce service ne figure sur aucun document : utilisez « Réservation à la main »."), true);
    const nouvellesLignes = copie.contenu.lignes.map((l) => (copie.ids.includes(l.id) ? { ...l, date_service: jour.value || null } : l));
    copie.contenu = { ...copie.contenu, lignes: nouvellesLignes };
    const attendu = attenduDepuisFacture({ ligne_id: copie.ids[0], details: copie.ids.length > 1 ? { lignes_ids: copie.ids } : {} }, { contenu: copie.contenu });
    if (doc.envoye_le && !(await confirmer(tr("Dupliquer « {libelle} » ajoute des lignes à un document déjà envoyé le {date} : il faudra renvoyer la nouvelle version au client.", { libelle: r.libelle, date: formatDate(doc.envoye_le) }), tr("Dupliquer")))) return;
    let nouvelle = null;
    try {
      const reportes = r.champs && Object.keys(r.champs).length ? champsACopier(await chargerChamps(), "reservation", r.champs) : null;
      // La réservation d'abord : si le document ne suit pas, on la retire et rien ne reste facturé sans réservation.
      nouvelle = await inserer("reservations", {
        dossier_id: r.dossier_id, ligne_id: copie.ids[0], prestation_id: r.prestation_id || null, trajet_id: r.trajet_id || null, partenaire_id: r.partenaire_id || null,
        libelle: r.libelle, date_service: jour.value || null, heure_pickup: r.heure_pickup || "", lieu_pickup: r.lieu_pickup || "",
        personnes: { ...(r.personnes || {}), adultes: attendu.personnes.adultes, enfants: attendu.personnes.enfants },
        statut: "confirme", reference_partenaire: "", montant_vente: attendu.montant_vente ?? r.montant_vente ?? null, notes: "", paye_sur_place: !!r.paye_sur_place,
        // Un retour au point de départ dupliqué reste un retour au point de départ, avec son programme et sa durée.
        // L'origine d'un prix repris du client sans correction de Nani suit la copie (revue de la PR 307) : le contrôle ne lève jamais un net avec.
        // Les sièges enfant ou bébé suivent la copie (relecture de la PR 315).
        details: { ...(r.details && r.details.prix_origine ? { prix_origine: r.details.prix_origine } : {}), ...detailsAvecSieges({}, siegesLus(r.details || {})), ...(copie.ids.length > 1 ? { lignes_ids: copie.ids } : {}), ...(estRetourDepart(r) ? { type_trajet: r.details.type_trajet, programme_trajet: r.details.programme_trajet || "", ...(r.details.duree_h ? { duree_h: r.details.duree_h } : {}) } : {}), ...Object.fromEntries(["genre", "champs_voucher"].filter((k) => (r.details || {})[k]).map((k) => [k, r.details[k]])) },
        ...(reportes ? { champs: reportes } : {}),
      });
      try {
        await modifier("documents", doc.id, { contenu: copie.contenu, updated_at: new Date().toISOString() });
      } catch (err) {
        await supprimer("reservations", nouvelle.id).catch(() => {});
        throw err;
      }
      const n = voitNets() && peut("dossiers.ecrire") ? netReservation(r) : null;
      if (n && (n.net_prevu != null || n.commission_prevue != null)) await enregistrerLie("reservations_nets", "reservation_id", nouvelle.id, { net_prevu: n.net_prevu ?? null, net_paye: null, paye_le: null, commission_prevue: n.commission_prevue ?? null, commission_recue: null, commission_recue_le: null });
      await synchroniserDatesDossier(r.dossier_id);
      toast(tr("Service dupliqué."));
      apres();
    } catch (err) {
      toast(tr("Duplication impossible : {message}", { message: err.message }), true);
    }
  };
  const fermer = modal(
    tr("Dupliquer le service"),
    h(
      "div",
      { class: "modal-corps" },
      h("p", { class: "aide" }, r.libelle),
      champ(tr("Jour du double"), jour),
      h("p", { class: "aide" }, tr("Les lignes du service sont copiées sur le document, avec une réservation au même prestataire.")),
      h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", { class: "principal", type: "button", onclick: () => (fermer(), faire()) }, tr("Dupliquer")))
    ),
    { protege: false }
  );
}

// Les options et « Voucher modifié depuis l'envoi » se lisent sur la facture, que les listes ne chargent pas : elle est lue après l'affichage, puis
// les cartes des dossiers lus sont redessinées. Lecture ratée : la carte reste sans options, l'envoi du voucher et la feuille du jour réessaient.
export function listeReservations(rs, opts) {
  const ul = h("ul", { class: "cartes" }, rs.map((r) => h("li", { class: "carte", "data-reservation": r.id }, carteReservation(r, opts))));
  chargerDocumentsDe(rs).then((lus) => {
    if (lus.size) [...ul.children].forEach((li, i) => lus.has(rs[i].dossier_id) && li.replaceChildren(carteReservation(rs[i], opts)));
  }).catch((err) => console.warn("options des services", err));
  return ul;
}

// Supprime une réservation. En mode excursions la facture est la source du dossier : les lignes du service en sortent aussi, sinon elles
// resteraient facturées et affichées (date, prestataire, note sur place) pour un service qui n'existe plus. Renvoie true si c'est fait.
async function supprimerReservation(r) {
  // Relue avant d'être réécrite : la copie en mémoire (lue pour les options des listes) peut dater.
  try {
    if (modeExcursions()) await chargerDossier(r.dossier_id);
  } catch (err) {
    return toast(tr("Suppression impossible : {message}", { message: err.message }), true), false;
  }
  const factures = modeExcursions() ? etat.db.documents.filter((x) => x.dossier_id === r.dossier_id && (x.type === "facture" || x.type === "facture_locale")) : [];
  const changements = factures.map((doc) => ({ doc, suite: contenuSansReservation(doc.contenu, r, { nomPartenaire }) })).filter((x) => x.suite);
  const principale = changements.find((x) => x.doc.type === "facture");
  // Sans le droit de modifier les factures, on ne supprime pas à moitié : la facture garderait le service.
  if (changements.length && !peut("documents.ecrire")) return toast(tr("Ce service figure sur la facture, et votre rôle ne permet pas de la modifier : la réservation n'est pas supprimée."), true), false;
  const phrases = [tr("Supprimer la réservation « {libelle} » ?", { libelle: r.libelle })];
  if (principale) {
    const devise = principale.doc.contenu.devise || reglages().devise;
    phrases.push(tr("Ses lignes sont aussi retirées de la facture, dont le total passe de {avant} à {apres}.", { avant: formatMontant(totaux(principale.doc.contenu).net, devise), apres: formatMontant(totaux(principale.suite.contenu).net, devise) }));
    if (principale.doc.envoye_le) phrases.push(tr("La facture a été envoyée au client le {date} : il faudra lui renvoyer la nouvelle version.", { date: formatDate(principale.doc.envoye_le) }));
  }
  if (changements.some((x) => x.doc.type === "facture_locale")) phrases.push(tr("La facture locale est mise à jour aussi."));
  if (!(await confirmer(phrases.join(" "), tr("Supprimer"), true))) return false;
  // Gardé pour « Annuler » : la réservation, ses nets et les factures telles qu'elles étaient.
  const ligne = structuredClone(etat.brut.reservations.find((x) => x.id === r.id) || r);
  const nets = structuredClone(netReservation(r));
  const documents = [];
  try {
    for (const { doc, suite } of changements) {
      const avant = structuredClone(doc.contenu);
      const maj = await modifier("documents", doc.id, { contenu: suite.contenu, updated_at: new Date().toISOString() });
      documents.push({ id: doc.id, avant, apres: maj.contenu });
    }
    await supprimer("reservations", r.id);
    await synchroniserDatesDossier(r.dossier_id);
    (await import("./annuler-suppression.mjs")).reservationSupprimee({ ligne, nets, documents, apres: () => synchroniserDatesDossier(r.dossier_id) });
    return true;
  } catch (err) {
    toast(tr("Suppression impossible : {message}", { message: messageRefus(err) }), true);
    return false;
  }
}

// Nombre saisi au clavier du téléphone : la virgule décimale est acceptée.
const nb = (v) => num(String(v ?? "").trim().replace(",", "."));
// Un montant (vente, net, commission) : « 1.800 » et « 1,800 » sont mille huit cents (montant-calc.mjs). null : vide ou illisible.
const argent = (v) => lireMontant(v).valeur ?? null;

// Deux personnes sur la même réservation : les champs changés d'un seul côté se gardent, un champ changé des deux côtés est soumis au choix.
const ETIQUETTES_RESERVATION = { libelle: N_("Prestation"), partenaire_id: N_("Partenaire"), prestation_id: N_("Tarif du catalogue"), statut: N_("Statut"), reference_partenaire: N_("Référence du partenaire"), date_service: N_("Date du service"), heure_pickup: N_("Heure de pickup"), lieu_pickup: N_("Lieu de pickup"), personnes: N_("Personnes"), notes: N_("Notes"), montant_vente: N_("Montant vendu"), paye_sur_place: N_("Paiement") };
const arbitrerReservation = (r) => ({ conflits, courante, par }) =>
  demanderArbitrage({
    conflits, par, titreFiche: tr("La réservation « {libelle} »", { libelle: r.libelle || "" }),
    etiquettes: Object.fromEntries(Object.entries(ETIQUETTES_RESERVATION).map(([k, v]) => [k, tr(v)])),
    format: (cle, v) => (cle === "partenaire_id" ? (v ? nomPartenaire(v) : tr("Sans partenaire")) : cle === "prestation_id" ? (v ? ((etat.db.prestations.find((x) => x.id === v) || {}).libelle || "") : tr("Hors catalogue")) : cle === "statut" ? nomStatutResa(statutReservation(v)) : cle === "date_service" ? (v ? formatDate(v) : tr("Date à fixer")) : cle === "paye_sur_place" ? (v ? tr("sur place") : tr("chez nous")) : cle.startsWith("personnes.") ? (v === null || v === undefined ? "0" : String(v)) : null),
  });

// `base` : la ligne telle qu'elle est en base, quand `r` arrive déjà modifiée (carte « Modification » de l'Assistant) : la fusion d'une
// modification concurrente part d'elle, sinon le changement proposé passerait pour l'état d'origine et serait effacé en silence.
// Le choix des sièges est exigé pour un nouveau service, quand le nombre d'enfants et de bébés change, ou quand un choix déjà posé est effacé.
const petitsDe = (r) => (Number(((r && r.personnes) || {}).enfants) || 0) + (Number(((r && r.personnes) || {}).bebes) || 0);
export const siegesExiges = (base, petits) => !(base && base.id) || petits !== petitsDe(base) || siegesChoisis(siegesLus((base && base.details) || {}));
// `avantEnregistrer()` (carte de l'Assistant, migration 133) : rend le motif d'arrêt juste avant d'écrire (carte reprise ailleurs), ou null.
// `carte` : la réservation vient d'une carte de l'Assistant, aucune valeur de départ. `cachee` : envoyée sans être montrée (enregistrerReservation).
export function formulaireReservation(r, apres, { base = r, avantEnregistrer = null, carte = false, cachee = false } = {}) {
  const nets = voitNets() && peut("dossiers.ecrire");
  const n = r.id && nets ? netReservation(r) : null;
  const p = r.personnes || {};
  const libelle = h("input", { id: "r-lib", value: r.libelle || "", "aria-required": "true", autocomplete: "off" });
  const partenaire = h("select", { id: "r-part" }, h("option", { value: "" }, tr("Sans partenaire")), prestataires(etat.db.partenaires).filter((x) => x.actif !== false).sort((a, b) => a.nom.localeCompare(b.nom)).map((x) => h("option", { value: x.id }, x.nom)));
  partenaire.value = r.partenaire_id || "";
  const date = h("input", { id: "r-date", type: "date", value: r.date_service || "" });
  const heure = h("input", { id: "r-heure", type: "time", value: r.heure_pickup || "" });
  // Trajet du catalogue sans heure de pickup (contre-relecture de la PR 337) : le voucher imprime l'heure de départ à part, jamais comme pickup.
  // Un minivan partagé n'imprime aucun départ (13.12.2026) : l'alerte ne doit pas l'annoncer.
  const sansDepart = () => {
    const tj = etat.db.trajets.find((t) => t.id === r.trajet_id) || null;
    const pr = r.prestation_id ? etat.db.prestations.find((p) => p.id === r.prestation_id) || null : null;
    return typeVoucher(r, pr, partenaireDe(r.partenaire_id), tj, genresService(reglages())) === "transfert" && ((r.details || {}).type_transfert || typeTransfert(pr, r, tj)) === "partage";
  };
  const departTrajetR = (r.trajet_id && !sansDepart() && (etat.db.trajets.find((t) => t.id === r.trajet_id) || {}).depart) || "";
  const alerteHeure = h("p", { class: "aide alerte-heure", role: "status" });
  // Billet de bateau (14.12.2026) : le pickup n'est pas forcément compris. L'alerte d'heure ne vaut alors qu'avec un lieu de pickup saisi.
  let billet = false;
  const aidePickup = h("p", { class: "aide aide-pickup-billet", hidden: true }, tr("Facultatif pour un billet de bateau : seulement si le pickup est compris. Vide : aucun pickup sur le voucher."));
  const majAlerteHeure = () => {
    const manque = !!r.trajet_id && !heure.value && !(billet && !lieu.value.trim());
    alerteHeure.hidden = !manque;
    alerteHeure.textContent = manque ? (departTrajetR ? tr("Heure de pickup à vérifier : le voucher n'imprime que le départ du trajet ({heure}).", { heure: departTrajetR }) : tr("Heure de pickup à vérifier : rien ne s'imprime sur le voucher.")) : "";
  };
  heure.addEventListener("input", majAlerteHeure);
  heure.addEventListener("change", majAlerteHeure);
  const avecAlerte = (c, aide) => (c.append(aide), c);
  const lieu = h("input", { id: "r-lieu", value: r.lieu_pickup || "", placeholder: tr("Hôtel, chambre, vol") });
  lieu.addEventListener("input", majAlerteHeure);
  majAlerteHeure();
  const adultes = saisie(h("input", { id: "r-ad", value: p.adultes ?? 1 }), "entier");
  const enfants = saisie(h("input", { id: "r-enf", value: p.enfants ?? 0 }), "entier");
  const bebes = saisie(h("input", { id: "r-beb", value: p.bebes ?? 0 }), "entier");
  const statut = h("select", { id: "r-statut" }, Object.keys(STATUTS_RESERVATION).map((v) => h("option", { value: v }, nomStatutResa(v))));
  statut.value = statutReservation(r.statut);
  const reference = h("input", { id: "r-ref", value: r.reference_partenaire || "", placeholder: tr("Numéro donné par le partenaire") });
  const vente = entreeMontant({ id: "r-vente", value: r.montant_vente ?? "" });
  const venteInitiale = vente.value;
  // Le montant compris sous les quatre champs : posé en fin de formulaire, rappelé quand le code remplit un champ.
  let majCompris = () => {};
  // Les options du service (26.11.2026) : leur prix se change ici, comme celui du service ; « Vendu au client » suit.
  // Taxi : la course suit sa propre facture (suivreCourseTaxi), sans options à modifier ici.
  const blocOptions = modeExcursions() && !modeTaxi() && (peut("finances.voir") || (Array.isArray(r.options_ajout) && r.options_ajout.length)) ? blocOptionsReservation(r, { vente, personnes: () => ({ adultes: num(adultes.value) || 0, enfants: num(enfants.value) || 0 }), date: () => date.value, devise: reglages().devise || "THB" }) : null;
  // Tarif du catalogue (16.11.2026) : la prestation ou le trajet d'où vient le service. Il suit le partenaire : un tarif d'un autre partenaire ne
  // reste pas attaché au service (son voucher, sa facture et sa commission seraient ceux de l'autre). Choisir un tarif reprend son nom et son prix,
  // sauf ce qu'on a tapé soi-même ici.
  const langueDoc = langueClient(reglages()) === "en" ? "en" : "";
  const nomTarif = (x) => (langueDoc === "en" ? x.libelle_en || libelleClient(x.libelle) : x.libelle);
  const trajetActuel = r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) || null : null;
  const prestationActuelle = r.prestation_id ? etat.db.prestations.find((x) => x.id === r.prestation_id) || null : null;
  const valeurTarifInitiale = trajetActuel ? `t:${trajetActuel.id}` : r.prestation_id ? `p:${r.prestation_id}` : "";
  const tarif = h("select", { id: "r-tarif" });
  const aideTarif = h("p", { class: "aide", role: "status" });
  let libelleSaisi = false;
  let venteSaisie = false;
  // Le tarif ne change que si on touche au tarif ou au partenaire ici : un tarif supprimé du catalogue, ou absent de la liste, reste attaché
  // quand on ne modifie que l'heure ou le lieu.
  let tarifTouche = false;
  libelle.addEventListener("input", () => (libelleSaisi = true));
  vente.addEventListener("input", () => (venteSaisie = true));
  // Le prix d'un tarif est celui de la date du service et du groupe (périodes et paliers, prix-calc.mjs).
  const nbDe = (c) => nb(c.value) || 0;
  const quandSaisi = () => ({ date: date.value, personnes: nbDe(adultes) + nbDe(enfants) || null });
  const prestationChoisie = () => (tarif.value.startsWith("p:") ? etat.db.prestations.find((x) => x.id === tarif.value.slice(2)) || null : null);
  const remplirTarifs = () => {
    const pid = partenaire.value || null;
    const avant = tarif.options.length ? tarif.value : valeurTarifInitiale;
    const options = [h("option", { value: "" }, tr("Hors catalogue"))];
    if (trajetActuel && (trajetActuel.partenaire_id || null) === pid) options.push(h("option", { value: `t:${trajetActuel.id}` }, tr("Trajet : {de} → {vers}, {depart}", { de: trajetActuel.de, vers: trajetActuel.vers, depart: trajetActuel.depart || "" })));
    // Les frais réglés sur place par le client ne sont pas des services : ils restent des notes de la facture.
    // Une option (migration 130) n'est pas un tarif du service : elle se choisit dans « Options ».
    const liste = etat.db.prestations.filter((x) => (x.partenaire_id || null) === pid && !estPrestationOption(x) && ((!x.sur_place && x.actif !== false) || x.id === r.prestation_id)).sort((a, b) => a.libelle.localeCompare(b.libelle));
    for (const x of liste) {
      const p = tarifAu(x, quandSaisi()).prix_vente;
      options.push(h("option", { value: `p:${x.id}` }, p === null || p === undefined ? x.libelle : `${x.libelle} · ${prix(p)}${x.unite ? ` ${libelleUnite(x.unite)}` : ""}`));
    }
    tarif.replaceChildren(...options);
    tarif.value = options.some((o) => o.value === avant) ? avant : "";
  };
  const majAideTarif = () => {
    const ancien = valeurTarifInitiale && tarif.value !== valeurTarifInitiale ? (trajetActuel ? trajetActuel.partenaire_id : prestationActuelle && prestationActuelle.partenaire_id) : null;
    const choisi = tarif.value.startsWith("p:") ? etat.db.prestations.find((x) => x.id === tarif.value.slice(2)) : null;
    aideTarif.textContent =
      choisi && (choisi.prix_vente === null || choisi.prix_vente === undefined) ? tr("Ce tarif n'a pas de prix de vente : indiquez le montant vendu au client.")
      : !tarif.value && ancien && (partenaire.value || null) !== (ancien || null) ? tr("Le tarif d'avant est celui de {ancien} : choisissez un tarif de ce partenaire, ou gardez « Hors catalogue ».", { ancien: nomPartenaire(ancien) || tr("sans partenaire") })
      : !tarif.value ? tr("Service hors catalogue : son nom et son prix sont ceux saisis ici.")
      // Un trajet n'a ni période ni âge à dire ici.
      : !choisi ? ""
      : [
          aDesPeriodes(choisi) && !date.value ? tr("Ce tarif change avec la saison : indiquez la date du service pour son prix.") : mentionDuJour(choisi, quandSaisi()) ? tr("Prix : {mention}.", { mention: mentionDuJour(choisi, quandSaisi()) }) : "",
          texteAges(agesDuTarif(choisi, partenaireDe(choisi.partenaire_id))) ? `${texteAges(agesDuTarif(choisi, partenaireDe(choisi.partenaire_id)))}.` : "",
        ].filter(Boolean).join(" ");
    aideTarif.hidden = !aideTarif.textContent;
  };
  const poserPrixTarif = (choisi) => {
    // Une location « par jour » se compte en jours, pas en personnes.
    const quantite = choisi.unite === "day" ? Math.max(1, Number((r.details || {}).jours) || 1) : quantiteParDefaut(choisi.unite, { adultes: nbDe(adultes), enfants: nbDe(enfants) });
    const p = tarifAu(choisi, quandSaisi()).prix_vente;
    if (p === null || p === undefined) return;
    vente.value = String(Math.round((Number(p) * quantite + (blocOptions ? blocOptions.somme() : 0)) * 100) / 100);
    majCompris();
  };
  tarif.addEventListener("change", () => {
    tarifTouche = true;
    const choisi = tarif.value.startsWith("p:") ? etat.db.prestations.find((x) => x.id === tarif.value.slice(2)) : null;
    if (choisi) {
      if (!libelleSaisi) libelle.value = nomTarif(choisi);
      // Une location « par jour » se compte en jours, pas en personnes.
      // « Vendu au client » compte le service et ses options (relecture de la PR 359) : le nouveau tarif, plus les options gardées.
      if (!venteSaisie || !peut("partenaires.prix")) poserPrixTarif(choisi);
      proposerCommission();
    }
    if (blocOptions) blocOptions.tarif(choisi ? choisi.id : null);
    majAideTarif();
  });
  const netPrevu = entreeMontant({ id: "r-net", value: n && n.net_prevu != null ? n.net_prevu : "" });
  // Le net payé ne se saisit plus ici (relecture R404-14) : payer et annuler passent par « À payer aux partenaires », où la base
  // vérifie ce que la personne a vu, verrouille le service et garde chaque versement. Ici, on le lit.
  const netPayeLu = n && n.net_paye != null ? tr("{montant}, payé le {date}", { montant: prix(n.net_paye), date: n.paye_le ? formatDate(n.paye_le) : tr("date non notée") }) : tr("Rien de payé");
  // Service payé directement au prestataire : pas de net à lui verser, c'est lui qui reverse une commission. Quand la réservation vient d'une ligne
  // de facture, la case change aussi les lignes du document (avec confirmation du nouveau total).
  const liee = !!(r.ligne_id || (r.details && r.details.lignes_ids && r.details.lignes_ids.length));
  const surPlace = puceMode({ id: "r-place", valeur: modeReglement(r), onchange: () => (majCommission(), proposerCommission()) });
  const estSurPlace = () => surPlace.valeur() === SUR_PLACE;
  const commissionPrevue = entreeMontant({ id: "r-com", value: n && n.commission_prevue != null ? n.commission_prevue : "" });
  const commissionRecue = entreeMontant({ id: "r-com-recue", value: n && n.commission_recue != null ? n.commission_recue : "" });
  const commissionLe = h("input", { id: "r-com-le", type: "date", max: jourLocal(), value: (n && n.commission_recue_le) || "", onchange: () => erreurChamp(commissionLe, null) });
  const regleCommission = h("span", null);
  // La commission attendue se calcule d'après la règle chiffrée du partenaire tant qu'on ne l'a pas saisie soi-même.
  let commissionSaisie = commissionPrevue.value !== "";
  commissionPrevue.addEventListener("input", () => (commissionSaisie = commissionPrevue.value !== ""));
  const proposerCommission = () => {
    if (!nets || !estSurPlace() || commissionSaisie) return;
    const c = commissionPrevue_(regleCommissionDe(partenaire.value || null), { vente: argent(vente.value), net: argent(netPrevu.value), adultes: nb(adultes.value) || 0, enfants: nb(enfants.value) || 0 });
    if (c !== null) (commissionPrevue.value = String(c)), majCompris();
  };
  const majCommission = () => {
    const p = partenaireDe(partenaire.value);
    const regle = p && nets ? commissionsPartenaire(p, privePartenaire(p), true).join(" ") : "";
    const chiffree = nets && regleCommissionDe(partenaire.value || null);
    regleCommission.textContent = chiffree ? tr("Calculée d'après la règle de ce partenaire. Vous pouvez la corriger.") : regle ? tr("Règle de la fiche partenaire : {regle}", { regle }) : tr("Ce que le prestataire reversera après la prestation.");
    blocCommission.style.display = estSurPlace() ? "" : "none";
    blocNets.style.display = estSurPlace() ? "none" : "";
  };
  // Un service payé sur place ne doit rien au prestataire : le net n'a pas lieu d'être saisi.
  const blocNets = h("div", { class: "grille-form compacte" }, champ(tr("Net prévu"), netPrevu, tr("Ce que le partenaire facturera à l'agence.")), h("div", { class: "champ" }, h("span", { class: "etiquette-lue" }, tr("Net payé")), h("p", { class: "valeur-lue" }, netPayeLu), h("p", { class: "aide" }, tr("Pour payer ou annuler un paiement : section « À payer aux partenaires » du dossier."))));
  const blocCommission = h("div", { class: "grille-form compacte" }, champ(tr("Commission prévue"), commissionPrevue, h("span", null, regleCommission, mentionPartenaire(n), n && n.commission_corrigee_le ? h("span", { class: "mention-partenaire" }, " ", texteCorrection(n, prix), ".") : null)), champ(tr("Commission reçue"), commissionRecue), champ(tr("Reçue le"), commissionLe));
  partenaire.addEventListener("change", () => {
    // Le service prend le mode habituel de son partenaire, aussi quand on change le partenaire d'une réservation existante (16.11.2026) :
    // un autre prestataire se paie peut-être autrement. La puce reste modifiable.
    surPlace.definir(modeParDefaut(partenaireDe(partenaire.value || null)));
    tarifTouche = true;
    remplirTarifs();
    // La liste « Ajouter l'option » suit le tarif retenu pour ce partenaire (remplirTarifs ne déclenche aucun événement).
    if (blocOptions) blocOptions.tarif(tarif.value.startsWith("p:") ? tarif.value.slice(2) : null);
    majAideTarif();
    majCommission();
    proposerCommission();
  });
  remplirTarifs();
  majAideTarif();
  // Tant que les options d'une réservation ouverte hors de son dossier ne sont pas lues, ni le tarif ni le partenaire ne changent : « Vendu
  // au client » les oublierait.
  if (blocOptions && !blocOptions.pret()) {
    tarif.disabled = true;
    partenaire.disabled = true;
    aideTarif.textContent = tr("Lecture des options du service…");
    aideTarif.hidden = false;
    blocOptions.quandPret(() => {
      tarif.disabled = false;
      partenaire.disabled = false;
      majAideTarif();
    });
  }
  // « Vendu au client » d'un service du catalogue : sans le droit « Modifier les prix de vente », il ne se change pas (décision 3, contrôle du
  // 17.11.2026, D3). Un tarif sans prix ou un service hors catalogue se remplit toujours.
  const droitPrix = peut("partenaires.prix");
  const majVenteFigee = () => {
    const fige = prixVenteFige({ prestation_id: tarif.value.startsWith("p:") ? tarif.value.slice(2) : null, trajet_id: tarif.value.startsWith("t:") ? tarif.value.slice(2) : null, montant_vente: vente.value.trim() === "" ? null : vente.value, date_service: date.value }, etat.db, { droitPrix });
    vente.disabled = fige;
    vente.title = fige ? tr("Prix du catalogue : votre rôle ne permet pas de le changer.") : "";
  };
  tarif.addEventListener("change", majVenteFigee);
  partenaire.addEventListener("change", majVenteFigee);
  majVenteFigee();
  // Prix figé d'un service saisi à la main : il suit les adultes et les enfants (prix du tarif, prix enfant compris), puisque la personne ne peut
  // pas le corriger (revue de la PR 217). Lié à une facture, le montant suit déjà la facture (suivreFacture).
  const venteSelonPersonnes = () => {
    if (!vente.disabled || liee) return;
    const prestation = tarif.value.startsWith("p:") ? etat.db.prestations.find((x) => x.id === tarif.value.slice(2)) || null : null;
    const trajet = tarif.value.startsWith("t:") ? etat.db.trajets.find((x) => x.id === tarif.value.slice(2)) || null : null;
    const v = venteDuTarif({ prestation, trajet, adultes: nb(adultes.value) || 0, enfants: nb(enfants.value) || 0, jours: details().jours, prestations: etat.db.prestations, date: date.value });
    if (v !== null) (vente.value = String(v)), majCompris();
  };
  for (const x of [adultes, enfants]) x.addEventListener("input", venteSelonPersonnes);
  tarif.addEventListener("change", venteSelonPersonnes);
  // Une date ou un groupe qui changent de période ou de palier. Une nouvelle réservation suit tant que « Vendu au client » est resté le prix
  // du catalogue ; un montant convenu ou tapé, et une réservation déjà enregistrée, ne changent jamais tout seuls : on le propose.
  const avisPrix = h("div", { class: "bandeau-info avis-prix", role: "status", hidden: true });
  const sommeOptions = () => (blocOptions ? blocOptions.somme() : 0);
  const rond = (v) => (v === null || v === undefined ? null : Math.round((v + sommeOptions()) * 100) / 100);
  // Ce que vaut le service au catalogue : d'après les lignes de sa facture (quantités, supplément, véhicules), sinon d'après le tarif. null
  // quand on ne sait pas : rien n'est proposé.
  const lignesDuTarif = !!(r.id && (r.ligne_id || ((r.details || {}).lignes_ids || []).length));
  if (lignesDuTarif && peut("finances.voir") && !dossierCharge(r.dossier_id)) chargerDossier(r.dossier_id).catch(() => {});
  const valeurCatalogue = (choisi, e) => {
    const quand = { date: e.date, personnes: e.adultes + e.enfants || null };
    const catalogue = { prestations: etat.db.prestations, netDe: netPrestation };
    if (lignesDuTarif && (r.prestation_id || null) === choisi.id) {
      const ids = new Set([r.ligne_id, ...((r.details || {}).lignes_ids || [])].filter(Boolean));
      const docs = etat.db.documents.filter((x) => x.dossier_id === r.dossier_id && ((x.contenu || {}).lignes || []).some((l) => ids.has(l.id)));
      const doc = docs.find((x) => x.type !== "devis") || docs[0];
      if (!doc) return null;
      const apres = { date_service: e.date || null, personnes: { ...p, adultes: e.adultes, enfants: e.enfants } };
      const s = suitesDocuments([doc], r, { avant: { date_service: r.date_service, personnes: p }, apres });
      const contenu = s.changements.length ? s.changements[0].suite : doc.contenu;
      // La facture ne sait pas suivre ce nombre de personnes : la quantité est inconnue.
      const ecart = ecartReservation({ ...r, ...apres }, { contenu });
      if (ecart && ecart.champs.some((x) => x.cle === "personnes")) return null;
      const lignes = contenu.lignes.filter((l) => new Set([...ids, ...s.ajoutees]).has(l.id));
      return rond(valeurDesLignes(lignes, quand, catalogue));
    }
    const jours = (r.details || {}).jours;
    if (r.id && quantiteIncertaine(choisi, jours)) {
      const ouverture = valeurSansLigne(choisi, { date: r.date_service || "", adultes: Number(p.adultes) || 0, enfants: Number(p.enfants) || 0, jours }, etat.db.prestations);
      if (ouverture === null || rond(ouverture) !== Math.round((Number(r.montant_vente) || 0) * 100) / 100) return null;
    }
    return rond(valeurSansLigne(choisi, { ...e, jours }, etat.db.prestations));
  };
  // Les deux façons dont le champ se remplit d'après le tarif : au choix du tarif (prix × quantité) et selon les personnes (prix enfant compris).
  const auCatalogue = (choisi, e) => {
    const unite = tarifAu(choisi, { date: e.date, personnes: e.adultes + e.enfants || null }).prix_vente;
    const quantite = choisi.unite === "day" ? Math.max(1, Number((r.details || {}).jours) || 1) : quantiteParDefaut(choisi.unite, e);
    const complet = venteDuTarif({ prestation: choisi, adultes: e.adultes, enfants: e.enfants, jours: (r.details || {}).jours, prestations: etat.db.prestations, date: e.date });
    return { simple: rond(unite === null || unite === undefined ? null : Number(unite) * quantite), complet: rond(complet) };
  };
  const etatSaisi = () => ({ date: date.value, adultes: nb(adultes.value) || 0, enfants: nb(enfants.value) || 0 });
  let etatVu = { date: r.date_service || "", adultes: Number(p.adultes ?? 1) || 0, enfants: Number(p.enfants) || 0 };
  tarif.addEventListener("change", () => ((etatVu = etatSaisi()), (avisPrix.hidden = true)));
  const suivrePeriode = () => {
    const choisi = prestationChoisie();
    remplirTarifs();
    majAideTarif();
    avisPrix.hidden = true;
    const avantEtat = etatVu;
    etatVu = etatSaisi();
    // Le prix enfant peut venir d'un tarif à part, qui a ses propres périodes.
    if (!choisi || !(aDesVariantes(choisi) || aDesVariantes(prestationEnfantSeparee(choisi, etat.db.prestations)))) return;
    // Prix figé : `venteSelonPersonnes` le calcule déjà ; la date d'une nouvelle réservation le recalcule aussi.
    if (vente.disabled) {
      if (!r.id) venteSelonPersonnes();
      if (!r.id || !peut("finances.voir")) return proposerCommission();
    }
    if (!peut("finances.voir")) return;
    const avant = auCatalogue(choisi, avantEtat);
    const maintenant = auCatalogue(choisi, etatVu);
    const lu = argent(vente.value);
    if (!r.id && !vente.disabled) {
      const suivi = lu === null || lu === avant.simple ? maintenant.simple : lu === avant.complet ? maintenant.complet : null;
      if (suivi !== null) return (vente.value = String(suivi)), majCompris(), proposerCommission();
    }
    const total = valeurCatalogue(choisi, etatVu);
    // Le même prix qu'à l'ouverture (même période, même palier) : rien à dire.
    const ouverture = (r.prestation_id || null) === choisi.id ? valeurCatalogue(choisi, { date: r.date_service || "", adultes: Number(p.adultes) || 0, enfants: Number(p.enfants) || 0 }) : null;
    if (total === null || total === lu || (r.id && ouverture === total)) return;
    const mention = mentionDuJour(choisi, quandSaisi());
    // Le net de la période, pour qui le voit : la marge se juge sur les deux.
    const ligneNet = nets && !modeTaxi() ? netAu(choisi, netPrestation(choisi), quandSaisi()) : null;
    avisPrix.replaceChildren(
      h("p", null, mention ? tr("Au catalogue, ce service vaut maintenant {montant} ({mention}). Le montant vendu ne change pas tout seul.", { montant: prix(total), mention }) : tr("Au catalogue, ce service vaut maintenant {montant}, au prix habituel. Le montant vendu ne change pas tout seul.", { montant: prix(total) })),
      ligneNet && ligneNet.net !== null && ligneNet.net !== undefined ? h("p", { class: "aide" }, tr("Net au catalogue à cette date : {montant} {unite}.", { montant: prix(ligneNet.net), unite: libelleUnite(choisi.unite) })) : "",
      vente.disabled ? h("p", { class: "aide" }, tr("Prix du catalogue : votre rôle ne permet pas de le changer.")) : h("button", { class: "secondaire", type: "button", onclick: () => {
        vente.value = String(total);
        vente.dispatchEvent(new Event("input", { bubbles: true }));
        majCompris();
        proposerCommission();
        avisPrix.hidden = true;
      } }, tr("Vendre à {montant}", { montant: prix(total) }))
    );
    avisPrix.hidden = false;
  };
  // Les options proposées suivent d'abord : « Vendu au client » les compte dans le calcul qui suit.
  date.addEventListener("change", () => (blocOptions && blocOptions.redater(), majVenteFigee(), suivrePeriode()));
  for (const x of [adultes, enfants]) x.addEventListener("input", suivrePeriode);
  const champTarif = champ(tr("Tarif du catalogue"), tarif);
  champTarif.append(aideTarif);
  for (const x of [vente, adultes, enfants, netPrevu]) x.addEventListener("input", proposerCommission);
  // Une erreur disparaît dès que le champ est corrigé.
  for (const x of [libelle, adultes, enfants, bebes, vente, netPrevu, commissionPrevue, commissionRecue]) x.addEventListener("input", () => erreurChamp(x, null));
  majCommission();
  proposerCommission();
  const notes = h("textarea", { id: "r-notes", rows: 2 });
  // Genre de service de l'agence : il suit le tarif choisi, sauf choix fait à la main, et dit quels champs demander.
  const genres = genresService(reglages());
  const rattaches = genresRattaches(genres);
  const genreInitial = genreDeService(genres, r, prestationActuelle);
  const selGenre = h("select", { id: "r-genre" }, h("option", { value: "" }, tr("Aucun genre particulier")), genresProposes(genres).map((g) => h("option", { value: g.cle }, g.nom)));
  selGenre.value = genreInitial ? genreInitial.cle : "";
  const genreChoisi = () => genres.find((g) => g.cle === selGenre.value) || null;
  const duTarifChoisi = () => genreDeService(genres, null, etat.db.prestations.find((x) => x.id === (tarif.value.startsWith("p:") ? tarif.value.slice(2) : null)));
  let genreTouche = !!((r.details || {}).genre) && (r.details || {}).genre !== (((prestationActuelle || {}).details) || {}).genre;
  // Champs de l'agence (migration 187) : avant les notes internes, seulement si l'organisation en a.
  const propresR = blocChampsPropres("reservation", r, { ancre: notes, visible: (d, v) => champVisible(d, rattaches, genreChoisi(), v), requis: (d) => champRequis(d, genreChoisi()) });
  selGenre.addEventListener("change", () => ((genreTouche = true), propresR.actualiser()));
  const suivreTarif = () => {
    if (genreTouche) return;
    selGenre.value = (duTarifChoisi() || {}).cle || "";
    propresR.actualiser();
  };
  tarif.addEventListener("change", suivreTarif);
  // Changer de partenaire refait la liste des tarifs sans événement : le genre suit après.
  partenaire.addEventListener("change", () => queueMicrotask(suivreTarif));
  notes.value = r.notes || "";
  // Ce qui figure sur le voucher et que la réservation seule ne dit pas.
  const dt = r.details || {};
  const dossierR = etat.db.dossiers.find((x) => x.id === r.dossier_id);
  const clientR = (dossierR && etat.db.clients.find((c) => c.id === dossierR.client_id)) || {};
  // Ce que « Automatique » imprimera comme type de transfert : un trajet du catalogue donne « Shared minivan » d'office.
  const transfertAuto = typeTransfert(r.prestation_id ? etat.db.prestations.find((p) => p.id === r.prestation_id) || null : null, r, r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) || null : null);
  const cv = champsVoucher({ details: dt, prefixe: "v", dateService: () => date.value, dateInitiale: r.date_service, hotelFiche: hotelEtChambre(clientR, { entite_id: r.entite_id || (dossierR && dossierR.entite_id) || etat.entiteId }).hotel, transfertAuto });
  // Zone de l'hôtel sur la grille de pickup du partenaire : la zone et le départ remplissent l'heure, sans écraser une heure tapée à la main.
  let heureDeGrille = "";
  const zonesPickup = blocZonesPickup({
    id: "r-zones",
    partenaire: () => partenaireDe(partenaire.value || null),
    hotel: () => lieu.value,
    gardee: dt.pickup_zone || null,
    trajet: () => etat.db.trajets.find((t) => t.id === r.trajet_id) || null,
    surChoix: ({ heure: h2 }) => {
      const n = heureAPoser({ actuelle: heure.value, derniereGrille: heureDeGrille, nouvelle: h2 });
      if (n !== null) (heure.value = n), (heureDeGrille = n);
    },
  });
  // L'heure enregistrée est celle de la grille tant qu'elle lui est égale : un autre choix de zone la remplace, une heure tapée à la main reste.
  if (zonesPickup.valeur() && zonesPickup.heure() === heure.value) heureDeGrille = heure.value;
  partenaire.addEventListener("change", () => zonesPickup.rafraichir());
  // Un autre partenaire : les options de l'ancien partenaire quittent le service (une option est toujours du partenaire de son service).
  if (blocOptions) partenaire.addEventListener("change", () => blocOptions.partenaire(partenaire.value || null));
  // Une option par personne suit le nombre de personnes (sauf une quantité tapée dans le bloc).
  // Sur `change` : effacer « Adultes » pour retaper ne fait pas passer par un « 1 » intermédiaire.
  if (blocOptions) for (const x of [adultes, enfants]) x.addEventListener("change", () => (blocOptions.personnes(), blocOptions.redater()));
  lieu.addEventListener("change", () => zonesPickup.rafraichir());
  const zoneGardee = () => (zonesPickup.valeur() ? { pickup_zone: zonesPickup.valeur() } : {});
  // Le bloc Voucher ne montre que les champs du modèle de cette prestation.
  const prestation = r.prestation_id ? etat.db.prestations.find((p) => p.id === r.prestation_id) || null : null;
  const trajetR = r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) || null : null;
  const genresModele = genresService(reglages());
  const type = typeVoucher(r, prestation, partenaireDe(r.partenaire_id), trajetR, genresModele);
  // Modèle de voucher (audit n° 22 et 23) : choisi ici, sinon celui figé au premier envoi, sinon la déduction d'après la prestation et le libellé.
  const figees = valeursFigees(r);
  const modeleAuto = (figees && figees.modele) || typeVoucherDeduit(r, prestation, partenaireDe(r.partenaire_id), trajetR, genresModele);
  const modele = h("select", { id: "r-modele" }, h("option", { value: "" }, modeleAuto ? tr("Automatique : {modele}", { modele: TITRES_VOUCHER[modeleAuto] }) : tr("Automatique : pas de voucher")), MODELES_VOUCHER.map((m) => h("option", { value: m }, TITRES_VOUCHER[m])), h("option", { value: SANS_VOUCHER }, tr("Pas de voucher")));
  modele.value = modeleChoisi(r);
  const details = () => {
    const d = { ...Object.fromEntries(Object.entries(dt).filter(([k]) => k !== "pickup_zone" && k !== "modele_voucher")), ...zoneGardee(), ...cv.valeurs() };
    if (avecVoucher && modele.value) d.modele_voucher = modele.value;
    else if (!avecVoucher && dt.modele_voucher) d.modele_voucher = dt.modele_voucher;
    return d;
  };
  date.addEventListener("change", cv.majJours);
  const CHAMPS = cv.CHAMPS;
  // Les sièges saisis, enfant et bébé ensemble (sieges-calc.mjs), et le choix complet (un siège ou « Aucun siège »).
  const siegesSaisisTypes = () => siegesLus(cv.valeurs());
  const siegesSaisis = () => siegesTotal(siegesSaisisTypes());
  // Une location : la prise et le retour se lisent côte à côte, juste sous la date de départ.
  const RETOUR = ["retour_date", "retour_heure", "retour_lieu"];
  // Le bloc voucher n'existe qu'en excursions (Secret) ; Taxi n'a que ce qui s'imprime sur sa Booking confirmation (dépose, vol, bagages et sièges,
  // voir renderBookingConfirmation) ; ZTP n'en a aucun.
  const avecVoucher = modeExcursions() && !modeTaxi();
  const blocRetour = avecVoucher && type === "location" ? h("div", { class: "grille-form compacte" }, RETOUR.map((c) => CHAMPS[c]())) : null;
  // Le choix du modèle redessine les champs du bloc : ce qui est déjà tapé reste dans les champs, même cachés.
  const champsDuModele = h("div");
  const legende = h("legend");
  const dessinerModele = () => {
    const m = modele.value === SANS_VOUCHER ? null : modele.value || modeleAuto;
    legende.textContent = m ? TITRES_VOUCHER[m] : tr("Voucher");
    billet = m === "billet";
    aidePickup.hidden = !billet;
    majAlerteHeure();
    // Les sièges enfant ou bébé ne s'impriment que sur un voucher de transfert (et la Booking confirmation de Secret, qui en est un) : ailleurs,
    // le champ ne reste visible que tant qu'il a une valeur, pour qu'elle ne se garde jamais sans être vue (relecture de la PR 315).
    const siegesHorsModele = m && !champsVoucherDe(m, { trajet: !!r.trajet_id }).includes("sieges") && siegesSaisis() > 0;
    champsDuModele.replaceChildren(...(m ? [h("p", { class: "aide" }, tr("Ce qui s'imprime sur ce voucher en plus de la réservation. En automatique, le type et les frais de parc sont déduits de la prestation.")), h("div", { class: "grille-form" }, champsCourts(champsVoucherDe(m, { trajet: !!r.trajet_id }), m === "location" && blocRetour ? RETOUR : []).map((c) => CHAMPS[c]())), ...champsLongs(champsVoucherDe(m, { trajet: !!r.trajet_id })).map((c) => CHAMPS[c]()), ...(siegesHorsModele ? [CHAMPS.sieges(), m === "transfert" ? null : h("p", { class: "aide" }, tr("Les sièges ne s'impriment que sur un voucher de transfert : videz le champ s'ils ne servent plus."))] : [])] : [h("p", { class: "aide" }, tr("Ce service n'a pas de voucher : il ne figure ni dans les envois ni dans les PDF."))]));
  };
  modele.addEventListener("change", dessinerModele);
  if (avecVoucher) dessinerModele();
  // Partenaire ou tarif changé (contrôle du 17.11.2026, D4) : le modèle de voucher ne change pas en silence. Le modèle figé à l'envoi, choisi, ou
  // déduit jusqu'ici reste ; si le nouveau partenaire ou tarif en donnerait un autre, l'outil le propose.
  const propositionModele = h("p", { class: "aide proposition-modele", role: "status", hidden: true });
  const modeleAvant = modele.value === SANS_VOUCHER ? null : modele.value || modeleAuto || null;
  const majPropositionModele = () => {
    if (!avecVoucher) return;
    const pid = tarif.value.startsWith("p:") ? tarif.value.slice(2) : null;
    const tid = tarif.value.startsWith("t:") ? tarif.value.slice(2) : null;
    const memeService = (partenaire.value || null) === (r.partenaire_id || null) && pid === (r.prestation_id || null) && tid === (r.trajet_id || null);
    const p2 = pid ? etat.db.prestations.find((x) => x.id === pid) || null : null;
    const t2 = tid ? etat.db.trajets.find((x) => x.id === tid) || null : null;
    const nouveau = typeVoucherDeduit({ ...r, prestation_id: pid, trajet_id: tid, libelle: libelle.value }, p2, partenaireDe(partenaire.value || null), t2, genresModele) || null;
    // Le modèle d'avant devient un choix explicite : il ne suivra plus la déduction d'après le nouveau partenaire.
    if (!memeService && modele.value === "") {
      modele.value = modeleAvant || SANS_VOUCHER;
      dessinerModele();
    }
    const actuel = modele.value === SANS_VOUCHER ? null : modele.value || modeleAuto || null;
    propositionModele.replaceChildren();
    propositionModele.hidden = memeService || actuel === nouveau;
    if (propositionModele.hidden) return;
    propositionModele.append(
      tr("Avec ce partenaire, le voucher serait « {nouveau} ». Le modèle « {actuel} » est gardé.", { nouveau: nouveau ? TITRES_VOUCHER[nouveau] : tr("Pas de voucher"), actuel: actuel ? TITRES_VOUCHER[actuel] : tr("Pas de voucher") }),
      " ",
      h("button", { class: "lien", type: "button", onclick: () => { modele.value = nouveau || SANS_VOUCHER; dessinerModele(); majPropositionModele(); } }, nouveau ? tr("Prendre « {modele} »", { modele: TITRES_VOUCHER[nouveau] }) : tr("Passer en « Pas de voucher »"))
    );
  };
  for (const x of [tarif, partenaire]) x.addEventListener("change", majPropositionModele);
  modele.addEventListener("change", majPropositionModele);
  // Net et commission prévus : ceux de l'ancien partenaire ou de l'ancien tarif ne restent pas (D4). Tant qu'ils ne sont ni payés ni retapés ici,
  // ils sont vidés avant l'enregistrement et la base les recalcule d'après le nouveau tarif (migration 32), comme pour une création.
  let netTape = false;
  let commissionTapee = false;
  netPrevu.addEventListener("input", () => (netTape = true));
  commissionPrevue.addEventListener("input", () => (commissionTapee = true));
  const netLibre = !n || (n.net_paye == null && !n.paye_le);
  const commissionLibre = !n || (n.commission_recue == null && !n.commission_recue_le);
  const majNetsAvantChangement = () => {
    if (!nets || !r.id) return;
    const pid = tarif.value.startsWith("p:") ? tarif.value.slice(2) : null;
    const tid = tarif.value.startsWith("t:") ? tarif.value.slice(2) : null;
    const change = (partenaire.value || null) !== (r.partenaire_id || null) || pid !== (r.prestation_id || null) || tid !== (r.trajet_id || null);
    const indication = tr("Recalculé à l'enregistrement, d'après le nouveau tarif");
    if (change && netLibre && !netTape) (netPrevu.value = ""), (netPrevu.placeholder = indication), majCompris();
    if (change && commissionLibre && !commissionTapee) (commissionPrevue.value = ""), (commissionPrevue.placeholder = indication), (commissionSaisie = false), majCompris();
  };
  for (const x of [tarif, partenaire]) x.addEventListener("change", majNetsAvantChangement);
  let siegesConfirmes = "";
  const blocVoucher = modeTaxi()
    ? h("fieldset", null, h("legend", null, tr("Confirmation de réservation")), h("p", { class: "aide" }, tr("Ce qui s'imprime sur la confirmation de réservation en plus de la course.")), h("div", { class: "grille-form" }, CHAMPS.type_trajet(), CHAMPS.drop_off(), CHAMPS.programme_trajet(), CHAMPS.duree_h(), CHAMPS.vol(), CHAMPS.bagages(), CHAMPS.sieges()), CHAMPS.remarques())
    : avecVoucher
    ? h("fieldset", null, legende, champ(tr("Modèle de voucher"), modele, tr("Automatique : déduit de la prestation et du libellé. Choisissez-le quand la déduction se trompe, ou « Pas de voucher » pour une option.")), propositionModele, champsDuModele)
    : null;
  const formulaire = h(
    "form",
    {
      class: "modal-corps formulaire-reservation",
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const { refusMontant } = await champMontant();
        // Les erreurs s'affichent sous le champ concerné, le premier champ en erreur prend le focus.
        const champsNombres = [adultes, enfants, bebes, vente, netPrevu, commissionPrevue, commissionRecue];
        for (const c of [libelle, ...champsNombres]) erreurChamp(c, null);
        if (!libelle.value.trim()) erreurChamp(libelle, tr("Indiquez la prestation."));
        const montants = [vente, netPrevu, commissionPrevue, commissionRecue];
        for (const c of champsNombres) {
          if (c.value.trim() === "") continue;
          if (montants.includes(c)) {
            const { erreur } = lireMontant(c.value);
            if (erreur) erreurChamp(c, refusMontant(erreur));
            continue;
          }
          const v = nb(c.value);
          if (v === null) erreurChamp(c, tr("Saisissez un nombre."));
          else if (v < 0) erreurChamp(c, tr("Le nombre ne peut pas être négatif."));
        }
        // Retour au point de départ : le programme est obligatoire, la durée lisible si elle est donnée.
        if (blocVoucher) cv.verifierTrajet();
        // Sièges enfant ou bébé (relecture de la PR 315) : 10 au plus ; plus que d'enfants et de bébés, Nani confirme en enregistrant de
        // nouveau (le nombre d'enfants peut être inconnu). Un enregistrement d'un geste (carte de l'Assistant) s'arrête donc ici.
        const champSieges = e.target.querySelector("#v-sieges");
        if (champSieges) {
          erreurChamp(champSieges, null);
          const s = siegesSaisis();
          const petits = (nb(enfants.value) || 0) + (nb(bebes.value) || 0);
          const cle = `${s}:${petits}`;
          if (s > SIEGES_MAX) erreurChamp(champSieges, tr("{n} sièges enfant ou bébé au plus.", { n: SIEGES_MAX }));
          // Un enfant ou un bébé (Jérémy, 22.11.2026) : child seats, baby seats ou « Aucun siège ». Exigé pour un nouveau service, quand les
          // enfants ou les bébés changent, ou quand un choix déjà fait est effacé ; une réservation d'avant sans choix s'enregistre encore
          // telle quelle (une carte « Modification » de l'heure ne bloque pas sur une question qu'on ne lui pose pas, relecture de la PR).
          else if (siegesAChoisir({ enfants: nb(enfants.value) || 0, bebes: nb(bebes.value) || 0, sieges: siegesSaisisTypes() }) && siegesExiges(base, petits)) erreurChamp(champSieges, tr(ERREURS_TRAJET.e_sieges_choix));
          else if (s > petits && siegesConfirmes !== cle) {
            siegesConfirmes = cle;
            erreurChamp(champSieges, tr("Plus de sièges que d'enfants et de bébés : vérifiez, puis enregistrez de nouveau pour confirmer."));
          }
        }
        // Commission reçue : pas à une date future. Seule une date changée ici est refusée, une ancienne n'empêche pas de corriger le reste.
        erreurChamp(commissionLe, null);
        if (commissionLe.value && commissionLe.value !== ((n && n.commission_recue_le) || "") && erreurDatePaiement(commissionLe.value, jourLocal()) === "futur") erreurChamp(commissionLe, tr("La date du paiement ne peut pas être dans le futur."));
        propresR.verifier();
        if (focusPremiereErreur(e.target)) return;
        if (blocOptions && blocOptions.erreur()) return toast(blocOptions.erreur(), true);
        const tarifPrestation = tarif.value.startsWith("p:") ? tarif.value.slice(2) : null;
        const tarifTrajet = tarif.value.startsWith("t:") ? tarif.value.slice(2) : null;
        const tarifChange = tarifTouche && ((tarifPrestation || null) !== (r.prestation_id || null) || (tarifTrajet || null) !== (r.trajet_id || null));
        const valeurs = { ...(tarifChange ? { prestation_id: tarifPrestation, trajet_id: tarifTrajet } : {}), libelle: libelle.value.trim(), partenaire_id: partenaire.value || null, date_service: date.value || null, heure_pickup: heure.value, lieu_pickup: lieu.value.trim(), personnes: { adultes: nb(adultes.value) || 0, enfants: nb(enfants.value) || 0, bebes: nb(bebes.value) || 0 }, statut: statut.value, reference_partenaire: reference.value.trim(), montant_vente: argent(vente.value), paye_sur_place: estSurPlace(), notes: notes.value.trim(), details: details() };
        Object.assign(valeurs, propresR.valeurs());
        // Le genre choisi et ce que ses champs impriment vont dans la réservation : le voucher se dessine sans relire les champs.
        const defsGenre = definitionsConnues();
        const detailsGenre = { ...(valeurs.details || r.details || {}) };
        if (genres.length) {
          const duTarif = (duTarifChoisi() || {}).cle || "";
          if (selGenre.value === duTarif) delete detailsGenre.genre;
          else detailsGenre.genre = selGenre.value || "aucun";
        }
        if (defsGenre) {
          const fr = langueClient(reglages()) !== "en";
          const texte = texteChampsVoucher(actives(defsGenre, "reservation"), rattaches, genreChoisi(), valeurs.champs || r.champs || {}, (d, v) => texteValeur(d, v, { oui: fr ? "Oui" : "Yes", non: fr ? "Non" : "No", date: formatDate }));
          if (texte) detailsGenre.champs_voucher = texte;
          else delete detailsGenre.champs_voucher;
        }
        valeurs.details = detailsGenre;
        // Annuler le service passe par SA fenêtre (une seule pour tout le dossier) : le reste du formulaire s'enregistre d'abord, le statut ne change pas ici.
        const veutAnnuler = !!r.id && statutReservation(valeurs.statut) === "annule" && statutReservation(base.statut) !== "annule";
        if (veutAnnuler) valeurs.statut = base.statut;
        // Et un service annulé qui reprend passe par « Rétablir » (ses lignes reviennent sur la facture, ses marques d'annulation partent), pas par un simple statut.
        const veutRetablir = !!r.id && statutReservation(base.statut) === "annule" && statutReservation(valeurs.statut) !== "annule";
        if (veutRetablir) valeurs.statut = base.statut;
        // Service sans ligne de facture (ajouté par carte) : ses options vont sur la réservation, leur prix est déjà dans « Vendu au client ».
        const optionsDetails = blocOptions ? blocOptions.detailsOptions() : null;
        if (optionsDetails) valeurs.details = { ...valeurs.details, options: optionsDetails };
        // Course hors catalogue passée en « retour au point de départ » (ou revenue à l'aller simple) : son libellé généré suit, sauf s'il a été réécrit ici.
        if (valeurs.libelle === (r.libelle || "").trim()) {
          const suivi = libelleSelonTrajet({ libelle: valeurs.libelle, libre: !r.prestation_id && !r.trajet_id, lieu: valeurs.lieu_pickup, details: valeurs.details });
          if (suivi) valeurs.libelle = suivi;
        }
        if (avantEnregistrer) {
          const arret = await avantEnregistrer().catch(() => tr("La carte n'a pas pu être vérifiée : rien n'a été enregistré, réessayez."));
          if (arret) return void toast(arret, true);
        }
        // Net et commission vidés avant l'écriture du service (D4) : remis tels quels si l'écriture échoue ou est abandonnée.
        let nouvelEssaiNets = null;
        try {
          // La facture suit la réservation (mode de règlement, date, personnes, annulation) par le chemin commun : total montré, confirmation si elle est partie.
          // Tout se compare à la ligne d'origine (`base`), pas à `r` déjà modifiée par une carte de l'Assistant (relecture de la PR 315) : la
          // date, les personnes et l'annulation proposées font suivre la facture comme une saisie à la main.
          const cmp = comparaisonEnregistrement(base, valeurs, { surPlace: estSurPlace() });
          const { modeChange, dateChangee } = cmp;
          // Libellé, partenaire, tarif et prix changés ici : les lignes de la facture (et du devis) suivent, avec le même avertissement (16.11.2026).
          const service = r.id ? { ...(valeurs.libelle !== (r.libelle || "").trim() ? { libelle: valeurs.libelle } : {}), ...((valeurs.partenaire_id || null) !== (r.partenaire_id || null) ? { partenaire_id: valeurs.partenaire_id } : {}), ...(tarifChange ? { prestation_id: tarifPrestation, trajet_id: tarifTrajet } : {}), ...(vente.value !== venteInitiale && valeurs.montant_vente !== null ? { montant_vente: valeurs.montant_vente } : {}), ...(blocOptions && blocOptions.voulues() ? { options: blocOptions.voulues(), ...(valeurs.montant_vente !== null ? { montant_vente: valeurs.montant_vente } : {}) } : {}) } : {};
          const suivi = await suivreFacture(base, valeurs, { avant: cmp.avant, apres: cmp.apres, mode: modeChange ? { surPlace: estSurPlace() } : null, montantSuit: vente.value === venteInitiale, service });
          if (!suivi) return;
          const { changements, ecartRestant } = suivi;
          if (suivi.montantVente !== null) valeurs.montant_vente = suivi.montantVente;
          await appliquerChangements(changements);
          // Partenaire ou tarif changé (D4) : le net et la commission de l'ancien sont vidés d'abord, la base les recalcule à l'écriture du service.
          const serviceChange = !!r.id && ((valeurs.partenaire_id || null) !== (r.partenaire_id || null) || tarifChange);
          const aVider = serviceChange && nets && n ? { ...(netLibre && !netTape && n.net_prevu != null ? { net_prevu: null } : {}), ...(commissionLibre && !commissionTapee && n.commission_prevue != null ? { commission_prevue: null } : {}) } : {};
          if (Object.keys(aVider).length) {
            await enregistrerLie("reservations_nets", "reservation_id", r.id, aVider);
            nouvelEssaiNets = Object.fromEntries(Object.keys(aVider).map((k) => [k, n[k]]));
          }
          const res = r.id ? await modifierProtege("reservations", r.id, valeurs, { base, arbitrer: arbitrerReservation(r) }) : await inserer("reservations", { dossier_id: r.dossier_id, ligne_id: r.ligne_id || "", prestation_id: r.prestation_id || null, trajet_id: r.trajet_id || null, ...valeurs });
          if (res && res.id && res.details === undefined) res.details = valeurs.details;
          // Pas de réservation écrite (conflit abandonné) : les nets d'avant reviennent.
          if (!res && nouvelEssaiNets) await enregistrerLie("reservations_nets", "reservation_id", r.id, nouvelEssaiNets);
          nouvelEssaiNets = null;
          if (!res) return;
          if (!r.id) await rattacherCourseTaxi(res);
          // Seuls les champs changés ici s'écrivent : la base recalcule le net et la commission prévus quand le tarif, les personnes ou le mode changent
          // (migration 32), et la valeur lue à l'ouverture ne doit pas écraser ce recalcul.
          const netsChanges = nets ? oublierPartiel(n, champsNetsChanges(n, { net_prevu: argent(netPrevu.value), commission_prevue: argent(commissionPrevue.value), commission_recue: argent(commissionRecue.value), commission_recue_le: commissionLe.value || null })) : {};
          // Ce que la base vient de recalculer n'est pas réécrit par le champ vidé (ou rempli d'après la règle) du formulaire.
          if (serviceChange && !netTape) delete netsChanges.net_prevu;
          if (serviceChange && !commissionTapee) delete netsChanges.commission_prevue;
          if (Object.keys(netsChanges).length) await enregistrerLie("reservations_nets", "reservation_id", res.id, netsChanges);
          if (r.id && dateChangee) await synchroniserDatesDossier(r.dossier_id);
          toast(ecartRestant && ecartRestant.length ? `${tr("Réservation enregistrée.")} ${tr("La facture garde l'ancienne valeur, à corriger dans la facture :")} ${ecartRestant.join(" ; ")}` : tr("Réservation enregistrée."));
          apres(res);
          if (veutAnnuler) await annulerService(res, () => {});
          if (veutRetablir) await retablirService(res, () => {});
        } catch (err) {
          if (nouvelEssaiNets) await enregistrerLie("reservations_nets", "reservation_id", r.id, nouvelEssaiNets).catch(() => {});
          toast(tr("Enregistrement impossible : {message}", { message: messageRefus(err) }), true);
        }
      },
    },
    champ(tr("Prestation"), libelle),
    // La référence s'imprime sur le voucher de Secret (« Operator ref. » dans Remarks, audit n° 61) ; Taxi ne l'imprime pas.
    h("div", { class: "grille-form" }, champ(tr("Partenaire"), partenaire), champTarif, genresProposes(genres).length ? champ(tr("Genre de service"), selGenre) : null, champ(tr("Statut"), statut), champ(tr("Référence du partenaire"), reference, modeExcursions() && !modeTaxi() ? tr("Imprimée sur le voucher, dans Remarks (« Operator ref. »).") : null)),
    h("div", { class: "grille-form compacte" }, champ(type === "location" ? tr("Date de départ") : tr("Date du service"), date), avecAlerte(champ(type === "location" ? tr("Heure de départ") : tr("Heure de pickup"), heure), alerteHeure), avecAlerte(champ(type === "location" ? tr("Lieu de départ ou de livraison") : tr("Lieu de pickup"), lieu), aidePickup)),
    zonesPickup.noeud,
    blocRetour,
    // Une location se compte en jours : ni adultes ni enfants à demander (les nombres déjà saisis sont conservés). Les bébés se demandent sur les billets de bateau, et partout dès qu'un bébé est noté.
    h("div", { class: "grille-form compacte" }, type === "location" ? null : champ(tr("Adultes"), adultes), type === "location" ? null : champ(tr("Enfants"), enfants), bebesDemandes(type, { trajet: !!r.trajet_id, bebes: p.bebes }) ? champ(tr("Bébés"), bebes) : null, peut("finances.voir") ? champ(tr("Vendu au client"), vente) : null),
    avisPrix,
    blocOptions ? blocOptions.noeud : null,
    h("div", { class: "champ champ-mode" }, h("span", { class: "etiquette" }, tr("Règlement")), surPlace, h("p", { class: "aide" }, tr("« Sur place » : le client paie le prestataire, qui reverse une commission. Rien à verser au prestataire ni à encaisser."))),
    nets ? blocNets : null,
    nets ? blocCommission : null,
    champ(tr("Notes internes"), notes, tr("Jamais sur le voucher.")),
    blocVoucher,
    // Supprimer à part, loin d'Enregistrer : un geste destructeur ne se tape pas par erreur en validant.
    r.id && peut("dossiers.ecrire") ? h("div", { class: "actions gauche" }, h("button", { class: "danger", type: "button", onclick: async () => { if (await supprimerReservation(r)) apres(null); } }, tr("Supprimer"))) : null,
    h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => apres(null) }, tr("Annuler")), h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))
  );
  champMontant().then(({ montrerCompris }) => {
    const majs = [vente, netPrevu, commissionPrevue, commissionRecue].map((x) => montrerCompris(x, () => reglages().devise, lireMontant));
    majCompris = () => majs.forEach((f) => f());
  });
  // Les réglages de l'agence sur ce formulaire (« Personnaliser »).
  appliquerFormulaire("reservation", formulaire, { nouveau: !r.id, fournis: champsFournis("reservation", r), defauts: !carte, exiger: !cachee, lien: !cachee });
  return formulaire;
}

// Crée une réservation par ligne de partenaire du document qui n'en a pas encore.
// `personnesDuDossier` : un service sans personnes (prix par véhicule, par bateau, au forfait) prend celles du dossier (service ajouté à un dossier existant).
// `personnesDossier` : { adultes, enfants } saisis au Nouveau dossier ; sans eux, ceux du dossier existant (`personnesDuDossier`). Un service sans
// ligne enfant prend les enfants du dossier quand sa quantité est celle du dossier (personnesSelonDossier, contrôle du 17.11.2026, D8).
export async function creerReservations(doc, { silencieux = false, personnesDuDossier: avecPersonnes = false, personnesDossier = null } = {}) {
  // Une variante ajoutée après coup (passager d'ATV, enfant) rejoint la réservation de son service : un seul voucher (19.11.2026).
  let rattachees = 0;
  for (const { reservation: r, lignes_ids } of rattachementsDepuisDocument(doc, etat.db.reservations.filter((x) => x.dossier_id === doc.dossier_id))) {
    try {
      const details = { ...(r.details || {}), lignes_ids };
      const attendu = attenduDepuisFacture({ ...r, details }, doc);
      const roles = rolesDuService((doc.contenu.lignes || []).filter((l) => lignes_ids.includes(l.id)));
      if (roles) details.roles = roles;
      const champs = { details };
      // Ce qui a été saisi à la main sur la réservation (remise, participants) est gardé : seul l'apport des nouvelles lignes s'ajoute.
      const avant = attenduDepuisFacture(r, doc);
      const nb = (x) => Number(x) || 0;
      if (attendu && !attendu.retiree) {
        if (!attendu.sansPersonnes) {
          const plus = (k) => nb(attendu.personnes[k]) - (avant && !avant.retiree && !avant.sansPersonnes ? nb(avant.personnes[k]) : 0);
          champs.personnes = { ...(r.personnes || {}), adultes: nb(r.personnes && r.personnes.adultes) + plus("adultes"), enfants: nb(r.personnes && r.personnes.enfants) + plus("enfants") };
        }
        if (attendu.montant_vente !== null) champs.montant_vente = Math.round((nb(r.montant_vente) + nb(attendu.montant_vente) - (avant && !avant.retiree ? nb(avant.montant_vente) : 0)) * 100) / 100;
        champs.paye_sur_place = attendu.paye_sur_place;
      }
      await modifier("reservations", r.id, champs);
      rattachees++;
    } catch (err) {
      toast(tr("Une réservation n'a pas pu être mise à jour : {message}", { message: err.message }), true);
    }
  }
  const existantes = etat.db.reservations.filter((r) => r.dossier_id === doc.dossier_id);
  const nouvelles = reservationsDepuisDocument({ ...doc, contenu: { ...doc.contenu, lignes: lignesRattachees(doc.contenu.lignes, etat.db) } }, { existantes, venteEtrangere: !!doc.contenu.devise && doc.contenu.devise !== reglages().devise, regleDe: regleCommissionDe, prestationDe: (id) => etat.db.prestations.find((p) => p.id === id) || null });
  const dossier = etat.db.dossiers.find((d) => d.id === doc.dossier_id);
  const clientDuDossier = (dossier && etat.db.clients.find((c) => c.id === dossier.client_id)) || {};
  if (!nouvelles.length) {
    if (rattachees) return silencieux ? undefined : toast(rattachees > 1 ? tr("Les services ajoutés rejoignent leur réservation : un seul voucher chacun.") : tr("Le service ajouté rejoint sa réservation : un seul voucher."));
    return toast(tr("Toutes les lignes de partenaires ont déjà leur réservation."));
  }
  let n = 0;
  // Les nets recalculés par la base se relisent en une fois, à la fin de la boucle.
  await avecNetsGroupes(async () => { for (const { reservation, net, commission_prevue, participants } of nouvelles) {
    try {
      const { id, ...sansId } = reservation;
      // Le lieu de pickup du dossier est repris (dernier service, sinon adresse du client) : un service ajouté ne part pas sans lieu.
      sansId.lieu_pickup = sansId.lieu_pickup || lieuParDefaut([...existantes, ...etat.db.reservations.filter((x) => x.dossier_id === doc.dossier_id && !existantes.includes(x))], clientDuDossier, dossier && dossier.entite_id);
      // La marque dit que ces personnes viennent du dossier : 1 adulte pour 1 véhicule n'est pas une quantité prise pour des personnes, et 3 personnes
      // facturées au prix adulte peuvent être 2 adultes et 1 enfant.
      const duDossier = personnesPourService({ fixes: personnesDossier, duDossier: avecPersonnes, reservations: etat.db.reservations.filter((x) => x.dossier_id === doc.dossier_id) });
      const p = duDossier && !participants ? personnesSelonDossier(sansId.personnes, duDossier, ((sansId.prestation_id && etat.db.prestations.find((x) => x.id === sansId.prestation_id)) || {}).unite || "") : null;
      if (p) (sansId.personnes = { ...(sansId.personnes || {}), ...p }), (sansId.details = { ...(sansId.details || {}), personnes_du_dossier: true });
      const res = await inserer("reservations", sansId);
      if ((net !== null || commission_prevue !== undefined) && voitNets() && peut("dossiers.ecrire")) await enregistrerLie("reservations_nets", "reservation_id", res.id, { net_prevu: net, net_paye: null, paye_le: null, ...(commission_prevue !== undefined ? { commission_prevue } : {}) });
      n++;
    } catch (err) {
      toast(tr("Une réservation n'a pas pu être créée : {message}", { message: err.message }), true);
    }
  } });
  await synchroniserDatesDossier(doc.dossier_id);
  if (!silencieux) toast(pluriel(n, N_("{n} réservation créée."), N_("{n} réservations créées.")));
}


// Ajouter des services à un dossier existant : les lignes vont dans la facture (créée si besoin), puis chacune a sa réservation.
// Les champs de l'agence sont communs à toutes ses entreprises, les genres non : un champ coché dans le genre d'UNE entreprise (« Taille des
// palmes » pour la plongée) n'est pas demandé à toutes les réservations des autres.
const genresRattaches = (genres) => [...genres, ...entitesAccessibles().filter((e) => e.id !== etat.entiteId).flatMap((e) => genresService(reglagesDe(e.id)))];

// Les informations de genre encore vides d'un service (champs obligatoires de l'agence), ou [].
export async function manquantsDuService(r) {
  const genres = genresService(reglages());
  const defs = await chargerChamps();
  const genre = genreDeService(genres, r, etat.db.prestations.find((x) => x.id === r.prestation_id));
  return manquantsDuGenre(actives(defs, "reservation"), genresRattaches(genres), genre, r.champs || {});
}

// Après un ajout : la fiche de chaque service neuf à qui il manque une information de son genre s'ouvre, l'une après l'autre.
async function demanderInformations(ids, apres) {
  for (const id of ids) {
    const r = etat.db.reservations.find((x) => x.id === id);
    if (!r || !genreDeService(genresService(reglages()), r, etat.db.prestations.find((x) => x.id === r.prestation_id)) || !(await manquantsDuService(r)).length) continue;
    await new Promise((fini) => {
      const fermer = modal(tr("Informations pour « {libelle} »", { libelle: r.libelle }), formulaireReservation(r, () => (fermer(), apres())), { brouillon: `reservation:${r.id}`, ferme: fini });
    });
  }
}

export async function ajouterServices(d, doc, apres) {
  const regl = reglages();
  const langue = langueClient(regl) === "en" ? "en" : "";
  let cibleId = doc ? doc.id : null;
  // La fenêtre reste ouverte pour enchaîner les ajouts : un à la fois, chacun sur la version courante de la facture.
  let file = Promise.resolve();
  async function ajouter(nouvelles) {
    try {
      const lignes = nouvelles.map((l) => ({ ...l, titre: l.kind === "texte" ? undefined : l.libelle, libelle: l.kind === "texte" ? l.libelle : descriptionService(l, langue), intro: "" }));
      let cible = cibleId ? etat.db.documents.find((x) => x.id === cibleId) : null;
      if (!cible) {
        cible = await inserer("documents", { dossier_id: d.id, type: "facture", date_emission: aujourdhui(), envoye_le: null, updated_at: new Date().toISOString(), contenu: { ...CONTENU_DEFAUT(), colonnes: "total", langue, variante: (regl.textes.variantes[0] || {}).id || "", equivalents: { actif: false }, lignes: [] } });
        cibleId = cible.id;
      }
      const contenu = structuredClone(cible.contenu);
      contenu.lignes = [...(contenu.lignes || []), ...lignes];
      const partenaires = [...new Set(contenu.lignes.map((l) => nomPartenaire(l.partenaire_id)).filter(Boolean))];
      if (partenaires.length) contenu.prestataire = partenaires.join(", ");
      const maj = await modifier("documents", cible.id, { contenu, updated_at: new Date().toISOString() });
      const avant = new Set(etat.db.reservations.map((r) => r.id));
      await creerReservations(maj, { personnesDuDossier: true });
      apres();
      // Sans attendre : l'ajout suivant ne dépend pas de ces réponses.
      demanderInformations(etat.db.reservations.filter((r) => !avant.has(r.id) && r.dossier_id === d.id).map((r) => r.id), apres);
    } catch (err) {
      toast(tr("Ajout impossible : {message}", { message: err.message }), true);
    }
  }
  // La fenêtre du catalogue se charge au clic : les cartes de service de l'accueil n'en ont pas besoin.
  const { choisirPrestation } = await import("./choix-prestation.mjs");
  choisirPrestation({ langue, devise: regl.devise, sansCompagnie: true, dossierId: d.id, onAjout: (nouvelles) => (file = file.then(() => ajouter(nouvelles))) });
}

// Le jour d'un service comme la maquette : « Aujourd'hui », « Demain », « Hier », sinon « lun. 7 déc. » (l'année seulement si ce n'est pas celle-ci).
export function jourRelatif(iso, ajd = jourLocal()) {
  if (!iso) return "";
  const utc = (x) => Date.UTC(+x.slice(0, 4), +x.slice(5, 7) - 1, +x.slice(8, 10));
  const ecart = Math.round((utc(iso) - utc(ajd)) / 86400000);
  if (ecart === 0) return tr("Aujourd'hui");
  if (ecart === 1) return tr("Demain");
  if (ecart === -1) return tr("Hier");
  const autreAnnee = iso.slice(0, 4) !== ajd.slice(0, 4);
  return new Intl.DateTimeFormat(localeActive(), { weekday: "short", day: "numeric", month: "short", ...(autreAnnee ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(utc(iso)));
}

// Les services d'un dossier, dans sa fiche : une ligne par service (carteReservation sans dossier), puis « Ajouter un service » comme la
// maquette, avec la réservation à la main et la création depuis le document à côté. Le titre vient du groupe de la fiche (Services, Course, Devis).
export function sectionReservationsDossier(d, doc) {
  const rs = etat.db.reservations.filter((r) => r.dossier_id === d.id).sort((a, b) => (a.date_service || "9999").localeCompare(b.date_service || "9999") || (a.heure_pickup || "99").localeCompare(b.heure_pickup || "99"));
  const ecrit = peut("dossiers.ecrire");
  const rafraichir = () => naviguer(location.hash);
  const manquantes = doc ? reservationsDepuisDocument(doc, { existantes: rs, prestationDe: (id) => etat.db.prestations.find((p) => p.id === id) || null }).length : 0;
  const ecart = doc && !modeTaxi() ? (r) => ecartReservation(r, doc) : null;
  return h(
    "div",
    { class: "f-services", id: "services" },
    rs.length
      ? h("ul", { class: "f-svc" }, rs.map((r) => h("li", { class: "f-svc-ligne", "data-reservation": r.id }, carteReservation(r, { avecDossier: false, apres: rafraichir, ecart }))))
      : h("p", { class: "vide-court" }, doc && manquantes ? tr("Les lignes de partenaires du document peuvent devenir des réservations en un clic.") : tr(reservationsVides(reglages()).fiche)),
    ecrit
      ? h(
          "p",
          { class: "f-gestes f-gestes-services" },
          modeExcursions() && !d.annule ? h("button", { class: "lien f-ajout", type: "button", onclick: () => ajouterServices(d, doc, rafraichir) }, icone("ajouter", 18), h("span", null, tr("Ajouter un service"))) : null,
          manquantes ? h("button", { class: "principal petit", type: "button", onclick: async () => (await creerReservations(doc, { personnesDuDossier: true }), rafraichir()) }, doc.type === "devis" ? pluriel(manquantes, N_("Créer {n} réservation depuis le devis"), N_("Créer {n} réservations depuis le devis")) : pluriel(manquantes, N_("Créer {n} réservation depuis la facture"), N_("Créer {n} réservations depuis la facture"))) : null,
          d.annule ? null : h("button", { class: "lien", type: "button", onclick: () => { const fermer = modal(tr("Nouvelle réservation"), formulaireReservation({ dossier_id: d.id, date_service: d.date_depart || "" }, () => (fermer(), rafraichir())), { brouillon: `reservation-nouvelle:${d.id}` }); } }, modeExcursions() ? tr("Réservation à la main") : tr("Nouvelle réservation"))
        )
      : null
  );
}

// ---- Écran Réservations -------------------------------------------------------------------------------------
// Le menu « … » de l'en-tête sur téléphone.
function menuEntete() {
  const geste = (libelle, fait) => h("button", { class: "secondaire menu-geste", type: "button", onclick: () => (fermer(), fait()) }, libelle);
  const fermer = modal(tr("Réservations"), h("div", { class: "modal-corps menu-gestes" }, geste(tr("Feuille du jour"), ouvrirFeuilleDuJour), geste(tr("Messages types"), () => naviguer("#/messages"))), { feuille: true, protege: false });
}

export function vueReservations() {
  vueSelonAdresse("reservations");
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  // Le jour de l'organisation, pas celui de l'appareil : « À venir » compte comme la fiche du partenaire, même consulté depuis la Suisse.
  const ajd = jourLocal();
  // Recherche collante, période en puces, statut et partenaire dans la feuille « Filtrer » (à plat sur ordinateur).
  // La recherche tapée revient avec le retour (audit du 07.12.2026). Elle vit dans l'entrée d'historique, pas dans l'adresse : un nom de
  // client n'a rien à faire dans une adresse. Arrivé par le menu, l'écran repart vide ; une autre entreprise ne la reprend pas.
  const memo = (history.state || {}).rechercheReservations;
  const filtre = { periode: params.get("periode") || "avenir", statut: params.get("statut") || "", partenaire: params.get("partenaire") || "", q: memo && memo.entite === etat.entiteId ? memo.q : "" };
  // Journées dessinées : au retour d'une fiche, la liste est aussi longue qu'avant.
  let limite = (memo && memo.entite === etat.entiteId && memo.limite) || TRANCHE;
  const barre = barreFiltres({
    recherche: { valeur: filtre.q, placeholder: tr("Client, prestation, hôtel, référence"), libelle: tr("Rechercher") },
    puces: { options: [{ valeur: "avenir", libelle: tr("À venir et sans date") }, { valeur: "passees", libelle: tr("Passées") }, { valeur: "toutes", libelle: tr("Toutes") }], valeur: filtre.periode, libelle: tr("Période") },
    filtres: [
      { cle: "statut", libelle: tr("Statut"), type: "select", neutre: "", valeur: filtre.statut, options: [{ valeur: "", libelle: tr("Tous les statuts") }, ...Object.keys(STATUTS_RESERVATION).map((v) => ({ valeur: v, libelle: nomStatutResa(v) }))] },
      { cle: "partenaire", libelle: tr("Partenaire"), type: "select", neutre: "", valeur: filtre.partenaire, options: [{ valeur: "", libelle: tr("Tous les partenaires") }, ...etat.db.partenaires.filter((p) => etat.db.reservations.some((r) => r.partenaire_id === p.id)).sort((a, b) => a.nom.localeCompare(b.nom)).map((p) => ({ valeur: p.id, libelle: p.nom }))] },
    ],
    onchange: (v) => {
      Object.assign(filtre, { periode: v.puces, statut: v.statut, partenaire: v.partenaire, q: v.recherche });
      limite = TRANCHE;
      dessiner();
    },
  });
  const corps = h("div");
  const rafraichir = () => naviguer(location.hash);
  // Les lignes ajoutées dans « Personnaliser » sous chaque service (zone, référence, champs de l'agence…).
  const ajouts = (r) => {
    const textes = extrasChoisis(cleListe(), "reservations", contexteListes()).map((c) => texteCourt(c, r)).filter(Boolean);
    return textes.length ? h("span", { class: "carte-sous" }, textes.join(" · ")) : null;
  };
  const barreV = barreVues({
    liste: "reservations",
    filtres: () => ({ periode: filtre.periode, statut: filtre.statut, partenaire: filtre.partenaire, q: filtre.q }),
    appliquer: (v) => {
      const f = (v && v.filtres) || {};
      barre.definir({ recherche: f.q || "", puces: f.periode || "avenir", statut: f.statut || "", partenaire: f.partenaire || "" });
    },
    apres: () => dessiner(),
  });
  const sans = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  function dessiner() {
    const p = new URLSearchParams();
    for (const [k, v] of [["periode", filtre.periode], ["statut", filtre.statut], ["partenaire", filtre.partenaire]]) if (v && !(k === "periode" && v === "avenir")) p.set(k, v);
    history.replaceState({ ...(history.state || {}), rechercheReservations: { entite: etat.entiteId, q: filtre.q, limite } }, "", `#/reservations${p.toString() ? `?${p}` : ""}`);
    const mots = sans(filtre.q).split(/\s+/).filter(Boolean);
    // Une réservation d'un dossier annulé s'affiche comme annulée, même si on ne l'a pas encore marquée.
    const annules = dossiersAnnules();
    const rs = etat.db.reservations
      .map((r) => (annules.has(r.dossier_id) && r.statut !== "annule" ? { ...r, statut: "annule" } : r))
      .filter((r) => (filtre.periode === "toutes" ? true : filtre.periode === "passees" ? r.date_service && dateFinService(r) < ajd : !r.date_service || dateFinService(r) >= ajd))
      .filter((r) => (!STATUTS_RESERVATION[filtre.statut] ? true : statutReservation(r.statut) === filtre.statut))
      .filter((r) => !filtre.partenaire || r.partenaire_id === filtre.partenaire)
      .filter((r) => { const c = clientDe(r); const t = sans(`${r.libelle} ${c ? nomClient(c) : ""} ${r.lieu_pickup} ${(r.details && r.details.programme_trajet) || ""} ${r.reference_partenaire} ${nomPartenaire(r.partenaire_id)}`); return mots.every((m) => t.includes(m)); })
      .sort((a, b) => (filtre.periode === "passees" ? -1 : 1) * ((a.date_service || "9999").localeCompare(b.date_service || "9999") || (a.heure_pickup || "99").localeCompare(b.heure_pickup || "99")));
    corps.replaceChildren();
    if (!rs.length) return corps.append(vide(tr("Aucune réservation ne correspond"), etat.db.reservations.length ? tr("Changez la période, le statut ou le partenaire.") : tr(reservationsVides(reglages()).liste)));
    const jours = [...new Set(rs.map((r) => r.date_service || ""))];
    const parJour = new Map(jours.map((j) => [j, []]));
    for (const r of rs) parJour.get(r.date_service || "").push(r);
    // Une journée ne se coupe jamais : on s'arrête à la première qui dépasse la tranche.
    let dessinees = 0;
    const vus = jours.filter((j) => dessinees < limite && ((dessinees += parJour.get(j).length), true));
    // Une seule lecture pour toute la liste : les listes de chaque jour attendent la même.
    chargerDocumentsDe(rs.slice(0, dessinees)).catch(() => {});
    for (const jour of vus) {
      const du = parJour.get(jour);
      const titre = jour === "" ? tr("Sans date") : jour === ajd ? tr("Aujourd'hui, {dateTexte}", { dateTexte: dateTexte(jour) }) : jour === ajouter(ajd, 1) ? tr("Demain, {dateTexte}", { dateTexte: dateTexte(jour) }) : dateTexte(jour);
      corps.append(h("section", { class: "jour" }, h("h2", { class: "jour-titre" }, titre, h("span", { class: "tag" }, du.length)), listeReservations(du, { apres: rafraichir, jourEnTitre: true, ajouts })));
    }
    const suite = boutonPlus(rs.length - dessinees, () => ((limite += TRANCHE), dessiner()));
    if (suite) corps.append(suite);
  }
  dessiner();
  quandChampsPrets("reservations", () => corps.isConnected && dessiner());
  return h(
    "div",
    { "data-titre": tr("Réservations") },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Réservations")), h("p", { class: "sous seulement-bureau" }, tr("Les services confirmés de vos dossiers, jour par jour."))), h(
        "div",
        { class: "entete-actions" },
        h("button", { class: "secondaire seulement-bureau", type: "button", onclick: ouvrirFeuilleDuJour }, tr("Feuille du jour")),
        h("a", { class: "bouton secondaire seulement-bureau", href: "#/messages" }, tr("Messages types")),
        // Sur téléphone, les deux passent dans le menu « … » : la liste des jours commence plus haut (audit mobile n° 19, relecture de la PR 361).
        h("button", { class: "secondaire bouton-menu seulement-mobile", type: "button", "aria-haspopup": "dialog", "aria-label": tr("Plus d'actions"), title: tr("Plus d'actions"), onclick: menuEntete }, icone("ellipsis", 22))
      )
    ),
    barre.noeud,
    barreV.noeud,
    corps
  );
}

const ajouter = (iso, n) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
export { formatMontant };

// Commission saisie par le partenaire chauffeur lui-même (migration 115) : la fiche le dit, jamais confondue avec celle de l'équipe.
function mentionPartenaire(n) {
  if (!commissionDuPartenaire(n)) return null;
  return h("span", { class: "mention-partenaire" }, " ", n.commission_partenaire_le ? tr("Saisie par le partenaire le {date}.", { date: formatDate(String(n.commission_partenaire_le).slice(0, 10)) }) : tr("Saisie par le partenaire."));
}
