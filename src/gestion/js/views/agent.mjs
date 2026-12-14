// Onglet « Assistant » (19.11.2026) : on discute avec l'agent comme dans une messagerie, une conversation par client ou par demande,
// plusieurs ouvertes en parallèle. L'agent cherche, calcule et propose ; chaque proposition est une carte que la personne valide.
// L'onglet est la seule entrée des demandes et des confirmations collées (20.11.2026, décision de Jérémy). « Valider » enregistre d'un geste
// par le code habituel de l'outil (fiche de création du dossier, confirmation de course, formulaire de réservation), sans le réécrire : la
// fenêtre ne s'ouvre que s'il manque quelque chose ; la carte garde alors le motif. « Tout valider » fait de même pour toutes les cartes.
// Téléphone d'abord : la liste, puis le fil en plein écran avec la zone de saisie en bas. Ordinateur : la liste à gauche, le fil à droite.
import { etat, reglages, peut, naviguer, exemple, nomPartenaire, modeTaxi, estAdmin, enregistrerReglages, modifier, entitesAccessibles, changerEntite, confirmationPermise, permissionsDe, reglagesDe, voitToutDans } from "../etat.mjs";
import { h, toast, confirmer, modal, icone, vider, ajouter, squelette } from "../ui.mjs";
import { enteteSection } from "./pilotage-tete.mjs";
import { tr, N_, pluriel, langueActive, moisLong } from "../i18n.mjs";
import { morceauxLiens, adresseEcran } from "../agent-liens.mjs";
import { estOutilArgent, suggestionsArgent } from "../agent-argent-ecran.mjs";
import { separerResume, siegesAVerifier, siegesAChoisir, siegesDeCarte, lieuxAVerifier, lieuxManquants, avecLieuxSaisis, sansLien, manquesDossier, prixRefuse, prixAConfirmer, dossierRemplace, doublonPossible } from "../agent-calc.mjs";
import { agentActif, CLE_BROUILLON, filDepuis, listeConversations, quand, propositionDepuisCarte, reservationDepuisCarte, reservationModifiee, lignesFrise, reglageApplique, prestationModifiee, listeAmeliorations, bloquantsReponse, resteBloque, CONTROLE_IMPOSSIBLE, MONTANT_MASQUE, titreConversation, titreAutomatique, nomDepuisCartes, chercherConversations, echangeWhatsApp, dossiersDeLaCarte, montantsDuTexte } from "../agent-calc.mjs";
// Le même découpage que la recherche de WhatsApp : chaque mot qui commence par un mot cherché est marqué (AS-06).
import { morceauxSurlignes } from "../whatsapp-relie-calc.mjs";
import { texteDuree } from "../agent-planifier.mjs";
// detailMorceaux d'agent-temps.mjs, recopié : ce fichier (jumeau de la fonction) ne se charge qu'à l'ajout d'une durée (ajouterTemps).
const detailMorceaux = (morceaux = []) => morceaux.map((m) => (m.genre === "ferry" ? `ferry : ${texteDuree(m.duree_min)}` : `${m.de} → ${m.vers} : ${texteDuree(m.duree_min)}`)).join(", ");
import { lireMessage } from "../demande-calc.mjs";
import { numeroAffiche } from "../demandes-site-calc.mjs";
import { libelleUnite } from "../partenaires-calc.mjs";
import { lireConfirmation, ressembleAConfirmation } from "../confirmation-calc.mjs";
import { demandeDeTaxi, entrepriseTaxi } from "../taxi-calc.mjs";
import { aujourdhui, formatMontant } from "../calc.mjs";
import { phraseInterne } from "../agent-apprendre-texte.mjs";
import { rafraichirBandeauCredit } from "./bandeau-credit.mjs";
import { messageQuotaAtteint } from "../quota-ia-calc.mjs";
import { morceauxGras } from "../markdown-sur.mjs";
import { piecesSaisie, bullePieces, carteBrochure } from "./agent-pieces.mjs";
import { carteProcedure, enregistrerProcedure } from "./agent-cartes-procedure.mjs";
import { erreurFichier } from "../pieces-jointes.mjs";
import { espaceUnifie, carteUnifiee, avecCorrections, entrepriseSuivante, badgeModifiable, carteDeLEntreprise, ouvrirDansEntreprise, conversationsDesDeux, ordreEnvois, marqueUnifiee, LIBELLES_MARQUES } from "../espace-unifie-calc.mjs";
import { CLE_DEMANDE_AGENT, liaisonApresDossier, ERREURS_AGENT_WHATSAPP } from "../whatsapp-suivi-calc.mjs";
import { morceauxCitations, nomConversation, marqueEntite } from "../whatsapp-calc.mjs";
import { lienWhatsApp as lienBoiteWhatsApp } from "../agent-whatsapp-lecture.mjs";
import { apporteurConfirme, entreprisesSansFiche, lierDossierConversation, nomsApporteurAMasquer, poseApporteur } from "../apporteurs-calc.mjs";
import { conversationDansEntreprise } from "../telephone-carte-calc.mjs";
import { QUESTIONS_RAPIDES, CLE_QUESTION_AGENT, QUESTION_MAX, demandeAOuvrir, questionBoiteAOuvrir, questionsProposees } from "../whatsapp-relie-calc.mjs";
import { cartesVouchers } from "./agent-cartes-voucher.mjs";
import { signatureCarteVouchers } from "../agent-cartes-voucher-calc.mjs";
import { ligneSouvenir } from "./agent-souvenir.mjs";
import { CAPACITE_SOUVENIR } from "../agent-memoire.mjs";
import { boutonPasBien, boutonCopier } from "./agent-retour.mjs";
import { blocDevis, donneesAvecDevis } from "./devis-carte.mjs";
import { preparation, preparationComplete, optionsCarte, enregistrerReservation, ajouterParCarte, validerUnifie, avecDecisions, reservationDeLaCarte } from "./agent-valider.mjs";
import { donneesDossier, donneesService, blocService, pointCorrige } from "./agent-decisions.mjs";
import { sansProgramme } from "../decisions-champs.mjs";
import { texteControle } from "../agent-controles-textes.mjs";
import { textesDeNani, bornesEchange, auteursDesTextes } from "../devis-calc.mjs";
import { suivreFil } from "../fil-defilement.mjs";
import { creerSynchro, depotDuMagasin } from "../agent-brouillon.mjs";
import { menuAncre, menuAncrePossible } from "./agent-menu.mjs";
import { explication } from "./whatsapp-explication.mjs";
import { chargerPastille, pastilleVue, dansPastille } from "../agent-envois.mjs";
import { NOUVELLE, estEvenementItem, envoiDe, envoiEnCours, lancerEnvoi, suivreEnvoi, oublierEnvoi, memoire, renommerMemoire, lireBrouillon, garderBrouillon, clesDuFil, signatureCarte, placerEnfants, etatReponse, fusionnerFil } from "../agent-envois.mjs";
import { voitEquipe, CLE_FILTRE_EQUIPE, filtreLu, conversationsFiltrees, aMoi, prenomEquipe, proprietaireAffichee, auteurAffiche, reponseEnCours } from "../agent-equipe-calc.mjs";
import { tousLesPrix, tousLesNets } from "../prix-calc.mjs";
// Le nom du champ d'une carte « Modification » (22.11.2026 : sièges par type, bagages, remarque du voucher, note interne).
const LIBELLES_MODIF = { vol: N_("Numéro de vol"), sieges: N_("Sièges enfant"), sieges_bebe: N_("Sièges bébé"), sans_siege: N_("Aucun siège enfant ni bébé"), bagages: N_("Bagages"), drop_off: N_("Dépose"), remarque_voucher: N_("Remarque sur le voucher"), note_interne: N_("Note interne"), remarque: N_("Note interne"), option: N_("Option") };

// Une demande collée dans une autre entreprise que la sienne (« Transfer request » du site VIP Taxi Lanta dans Secret) : le message passe à
// l'Assistant de l'autre entreprise, dans une nouvelle conversation, prêt à être envoyé.

const ERREURS = {
  assistant_eteint: N_("L'assistant est éteint pour cette entreprise (Réglages)."),
  agent_eteint: N_("L'onglet Assistant est éteint pour cette entreprise (Réglages)."),
  droit_manquant: N_("Votre rôle ne permet pas d'utiliser l'assistant ici."),
  limite_du_jour: N_("Limite d'échanges du jour atteinte : l'assistant reprend demain."),
  plafond_du_mois: N_("Le plafond du mois de l'assistant est atteint : il reprend le 1er du mois prochain, ou plus tôt si l'administration relève le plafond."),
  credit_epuise: N_("Le service d'IA de l'assistant est indisponible pour l'instant. Le reste de l'outil marche normalement."),
  non_configure: N_("L'assistant n'est pas encore activé sur le serveur."),
  occupe: N_("L'assistant est très demandé : réessayez dans une minute."),
  refus: N_("L'assistant n'a pas traité ce message."),
  coupe: N_("La réponse était trop longue : demandez la suite."),
  // AS-05 : la personne a arrêté la réponse ; rien de partiel n'est gardé, « Relancer » repart du message.
  arret: N_("Réponse arrêtée."),
  trop_long: N_("L'assistant a pris trop de temps : demandez-lui de continuer."),
  hors_ligne: N_("Pas de connexion : le message n'est pas parti."),
  coupure: N_("La connexion a coupé pendant la réponse : rouvrez la conversation."),
  // « Relancer » une réponse déjà arrivée (autre onglet, autre appareil) : rien n'est refait.
  rien_a_reprendre: N_("La réponse est déjà arrivée : rien à relancer."),
  // « Réessayer » (migration 144)
  rien_a_reessayer: N_("Il n'y a pas de réponse à refaire."),
  pas_a_moi: N_("Seule la personne qui a ouvert la conversation peut refaire sa réponse."),
  carte_validee: N_("Une carte de cette réponse est déjà validée : elle ne se refait pas. Écrivez plutôt ce qui doit changer."),
  migration_manquante: N_("Les conversations ne sont pas encore installées dans la base."),
  conversation_introuvable: N_("Cette conversation n'existe plus."),
  // Migration 133 : une réponse est déjà en cours dans cette conversation (autre personne, autre onglet). Rien n'est parti.
  conversation_occupee: N_("L'assistant répond déjà dans cette conversation. Votre message n'est pas parti : il reste dans la zone de saisie, renvoyez-le dans un instant."),
  message_invalide: N_("Le message est vide ou trop long."),
  // 29.11.2026 : une panne dite clairement, avec ce qui arrive au message (il reste dans la zone de saisie, « Renvoyer »).
  non_connecte: N_("Votre session a expiré : reconnectez-vous. Votre message reste dans la zone de saisie."),
  indisponible: N_("L'assistant ne répond pas pour l'instant. Votre message reste dans la zone de saisie : renvoyez-le dans un instant."),
  base: N_("L'assistant ne répond pas pour l'instant. Votre message reste dans la zone de saisie : renvoyez-le dans un instant."),
};
// Le plafond du mois atteint : la fonction dit combien a été dépensé et quand l'assistant reprend.
function erreurTexte(code, detail = null) {
  if (code === "plafond_du_mois" && detail && Number(detail.plafond) > 0 && detail.reprise) {
    const montant = (x) => `${Number(x).toLocaleString(langueActive() === "en" ? "en-US" : "fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
    const jour = new Date(`${detail.reprise}T12:00:00Z`).toLocaleDateString(langueActive() === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
    return tr("Le plafond du mois de l'assistant est atteint ({depense} dépensés sur {plafond}). Il reprend le {jour}, ou plus tôt si l'administration relève le plafond dans « Suivi de l'assistant ».", { depense: montant(detail.depense ?? detail.plafond), plafond: montant(detail.plafond), jour });
  }
  // Lot L9 : le quota IA de l'organisation atteint (jamais un montant) ; la date de retour et le contact de l'éditeur.
  if (code === "quota_atteint") return tr(messageQuotaAtteint(detail || {}, langueActive()).cle, messageQuotaAtteint(detail || {}, langueActive()).valeurs) + (detail && detail.contact && detail.contact.libelle ? ` ${tr("Pour relever le quota, contactez l'éditeur du logiciel.")} ${detail.contact.libelle}` : "");
  return erreurFichier(code) || tr(ERREURS[code] || ERREURS_AGENT_WHATSAPP[code] || N_("L'assistant ne répond pas."));
}

// Demandes d'amélioration (fonction « ameliorations ») : motifs d'un refus et statut de chaque demande.
const ERREURS_AMELIORATION = {
  reserve_admin: N_("Seule une administratrice peut demander une amélioration."),
  // AS-01 : la demande part chez l'éditeur du logiciel, en public ; une agence cliente n'en envoie pas.
  reserve_editrice: N_("Les demandes d'amélioration se font auprès du support : rien n'est parti."),
  carte_introuvable: N_("Cette proposition n'existe plus."),
  deja_decidee: N_("Cette demande a déjà été envoyée ou écartée."),
  limite_du_jour: N_("Assez de demandes pour aujourd'hui : envoyez celle-ci demain."),
  titre_vide: N_("Donnez un titre à la demande."),
  texte_refuse: N_("Le texte sera public : retirez les noms, numéros, montants et liens, puis renvoyez."),
  non_configure: N_("Les demandes d'amélioration ne sont pas encore activées sur le serveur."),
  github_indisponible: N_("GitHub ne répond pas : rien n'est parti, réessayez plus tard."),
  // Migration 133 : la carte est tenue par une autre personne (validation en cours ailleurs).
  carte_prise: N_("Cette carte est en cours de validation ailleurs : rien n'est parti, réessayez dans un instant."),
  carte_expiree: N_("Cette carte a été laissée en cours par une autre personne : rien n'est parti."),
  migration_manquante: N_("Les demandes d'amélioration ne sont pas encore installées dans la base."),
  hors_ligne: N_("Pas de connexion : la demande n'est pas partie."),
};
const MOTIFS_TEXTE = {
  courriel: N_("une adresse e-mail"),
  telephone: N_("un numéro de téléphone"),
  lien: N_("un lien"),
  montant: N_("un montant ou un numéro"),
  acces: N_("une coordonnée bancaire ou un accès"),
  montant_interne: N_("un chiffre près d'un net ou d'une commission"),
  nom_propre: N_("un nom de client ou de prestataire"),
  texte_vide: N_("un texte vide"),
  texte_trop_long: N_("un texte trop long"),
};
const STATUTS_AMELIORATION = {
  envoyee: N_("Envoyée, en préparation"),
  pr_prete: N_("Prête, en relecture"),
  en_ligne: N_("Acceptée, en ligne"),
  refusee: N_("Non retenue"),
  echec: N_("En attente de l'éditeur"),
};

const PRIX_A_REDONNER = N_("Un prix a été refusé : redonnez-le à l'Assistant (« prix 3500 »).");
const PRIX_RETOUR_A_DIRE = N_("Indiquez le prix du retour sur la carte.");
const retourSansPrix = (r) => !!r && (r.prix === null || r.prix === undefined);
const PROGRAMME_A_DIRE = N_("Retour au point de départ : indiquez le programme sur la carte.");
const AVERTISSEMENTS = {
  doublon_possible: N_("Une autre carte porte le même service : ne validez que la bonne."),
  signature_retiree: N_("La signature en bas a été retirée : la réponse ne signe pas."),
  nom_prestataire: N_("Le message cite un partenaire : à retirer avant d'envoyer."),
  prenom_equipe: N_("Le message nomme quelqu'un de l'équipe : à retirer, la réponse ne signe pas."),
  prix_non_tape: N_("Un prix proposé ne venait ni du catalogue ni de vous : il a été laissé vide."),
  // 22.11.2026 : le prix écrit par le client, que Nani n'a pas corrigé ensuite. Repère seulement, rien n'est bloqué.
  prix_client_non_corrige: N_("Un prix vient du client et n'a pas été corrigé : vérifiez-le avant de valider."),
  // 22.11.2026 : le prix écrit par Nani à un nouveau client, sans fiche encore (clientProbable). Repère seulement, rien n'est bloqué.
  prix_nani_a_verifier: N_("Un prix vient d'un message de l'équipe à un contact pas encore relié à une fiche client : vérifiez-le avant de valider."),
  prix_egal_net: N_("Un prix proposé est égal à un net interne : il a été laissé vide."),
  // 04.12.2026 : le prix écrit par la personne est repris même s'il égale un net, et signalé seulement à qui voit les nets.
  prix_egal_net_tape: N_("Le prix que vous avez écrit est égal à un net du catalogue : il est repris tel quel, confirmez-le sur le bouton."),
  // 04.12.2026 : plusieurs lignes de même libellé ne diffèrent que par leur capacité (nombre de personnes).
  ligne_changee_capacite: N_("La ligne demandée ne convenait pas au nombre de personnes : la carte a pris la ligne de même libellé et de même formule dont la capacité convient."),
  capacite_a_verifier: N_("Le nombre de personnes ne tient dans aucune ligne de capacité de ce tarif : vérifiez la ligne choisie."),
  prix_client_sans_net: N_("Le prix écrit par le client n'a pas pu être comparé au net : il a été laissé vide."),
  prix_sous_net: N_("Le prix écrit par le client est au niveau du net ou en dessous : il a été laissé vide. Fixez-le avec « Vérifier avant »."),
  reference_inconnue: N_("Un service proposé n'existe pas au catalogue : choisissez-le à la main."),
  date_illisible: N_("Une date n'a pas pu être lue."),
  // Espace unifié Secret et Taxi (migration 63).
  entreprise_a_choisir: N_("Un service n'a pas d'entreprise : choisissez Secret ou Taxi sur le service."),
  catalogue_autre_entreprise: N_("Un tarif vient du catalogue de l'autre entreprise : vérifiez le service avant de l'ajouter."),
  // Contact WhatsApp apporteur (PR D) : la référence donnée par l'agent ne correspond à aucune fiche.
  apporteur_inconnu: N_("La référence donnée par l'assistant ne correspond à aucune fiche apporteur."),
  // Numéro de vol (21.11.2026) : contrôlé par la fonction, jamais deviné.
  vol_piece_jointe: N_("Numéro de vol lu sur une pièce jointe : vérifiez-le avant de valider."),
  // Relecture de la PR 315 : calculé par l'écran, jamais par la fonction.
  sieges_a_verifier: N_("Plus de sièges enfant ou bébé que d'enfants et de bébés : vérifiez avec « Vérifier avant »."),
  sieges_a_choisir: N_("Un enfant ou un bébé voyage : child seat, baby seat ou aucun siège ? Demandez-le au client, ou choisissez avec « Vérifier avant »."),
  // Relecture de la PR 332 : un transfert sans pickup ou sans dépose, rien n'est deviné (la fonction et l'écran, lieuxAVerifier).
  pickup_a_verifier: N_("Pickup à vérifier : la carte n'a pas de lieu de prise en charge. Remplissez-le sous le service."),
  dropoff_a_verifier: N_("Drop-off à vérifier : la carte n'a pas de lieu de dépose. Remplissez-le sous le service."),
  // Options d'un service (26.11.2026).
  option_seule: N_("Un service de la carte est l'option d'un autre : ajoutez-la sous ce service plutôt qu'en service à part."),
  option_inconnue: N_("Une option proposée n'est pas une option de ce service au catalogue : elle n'est pas reprise."),
  partenaire_a_verifier: N_("Le partenaire nommé n'a pas été reconnu : la réservation n'aura pas de partenaire, ajoutez-le après la création."),
  apres_conversation: N_("Proposée après la lecture d'une conversation : relisez le texte de près."),
  lieu_a_verifier: N_("Un lien Google Maps de la conversation n'a pas pu être lu, ou un lieu portait un lien : vérifiez la prise en charge et la dépose."),
  remarque_voucher_interne: N_("La remarque prévue pour le voucher citait un net, une commission ou un partenaire : elle reste en note interne."),
  vol_sans_source: N_("Un numéro de vol proposé n'était pas écrit dans la conversation : il a été laissé vide."),
  vol_illisible: N_("Un numéro de vol proposé n'a pas la forme d'un numéro de vol : il a été laissé vide."),
};
function texteAvertissement(a) {
  const [code, valeur] = String(a).split(/:(.*)/s);
  // Contrôles automatiques et relecture (agent-controles-textes.mjs).
  const controle = texteControle(code, valeur);
  if (controle) return controle;
  if (code === "montant_non_source") return tr("Montant sans source dans la conversation : {v}. À vérifier.", { v: valeur });
  if (code === "heure_non_source") return tr("Heure sans source dans la conversation : {v}. À vérifier.", { v: valeur });
  if (code === "mot_interne") return tr("Mot interne dans la réponse : « {v} ». À retirer.", { v: valeur });
  // Sans le droit de voir les nets, la valeur est une empreinte : elle ne s'affiche pas (revue de la PR 306).
  if (code === "montant_interne" && valeur.startsWith("#")) return tr("Un montant interne (net, marge ou commission) est dans la réponse. À retirer.");
  if (code === "montant_interne") return tr("Montant interne (net, marge ou commission) dans la réponse : {v}. À retirer.", { v: valeur });
  // 21.11.2026 : le net d'un autre service du catalogue ne bloque pas la copie (coïncidence fréquente sur un chiffre rond).
  if (code === "montant_egal_net") return valeur ? tr("Le montant {v} est aussi le net d'un autre service du catalogue. Vérifiez que c'est bien un prix de vente.", { v: valeur }) : tr("Un montant de la réponse est égal à un net interne. Vérifiez que c'est bien un prix de vente.");
  if (code === "montant_illisible") return tr("Un montant de la réponse n'a pas pu être lu. Écrivez-le avec des chiffres simples, par exemple 1,000.");
  if (code === "controle_impossible") return tr("Les nets n'ont pas pu être relus pour contrôler la réponse : elle ne se copie pas. Préparez-la de nouveau.");
  if (code === "nom_prestataire" && valeur) return tr("La réponse cite le partenaire « {v} » : à retirer.", { v: valeur });
  // Migration 133 : une alerte à relire, qui ne bloque ni la copie ni l'envoi.
  if (code === "mention_reprise") return tr("Vérifiez : la réponse semble parler du changement de personne (« {v} »).", { v: valeur });
  return tr(AVERTISSEMENTS[code] || N_("À vérifier."));
}

// Ce que l'agent est en train de faire, par outil (la fonction envoie le nom de l'outil).
const ETAPES = {
  // Notée par la fonction au début de chaque réponse (migration 140), avant le premier outil.
  reflechir: N_("L'assistant réfléchit"),
  chercher_catalogue: N_("Je cherche dans le catalogue"),
  horaires_trajet: N_("Je regarde les horaires"),
  situer_hotels: N_("Je situe les hôtels"),
  temps_de_route: N_("Je calcule le temps de route"),
  planifier_course: N_("Je calcule les horaires de la course"),
  chercher_clients: N_("Je cherche le client"),
  lire_donnees: N_("Je cherche dans les données"),
  consulter_procedure: N_("Je relis la procédure"),
  proposer_procedure: N_("Je prépare la procédure"),
  lire_dossier: N_("Je lis le dossier"),
  compta_dus: N_("Je regarde ce qui reste dû"),
  compta_mois: N_("Je fais le point du mois"),
  compta_a_boucler: N_("Je cherche ce qui manque"),
  compta_fiduciaire: N_("Je regarde la fiduciaire"),
  compta_detail: N_("Je reprends le calcul"),
  compta_noter: N_("Je prépare la carte"),
  compta_repondre: N_("Je prépare la réponse à cette question"),
  simuler_creation: N_("Je vérifie ce que la carte donnera"),
  relecture: N_("Je relis la carte"),
  proposer_dossier: N_("Je prépare le dossier"),
  proposer_reservation: N_("Je prépare le service"),
  proposer_modification: N_("Je prépare la modification"),
  proposer_reponse: N_("Je prépare la réponse"),
  estimer_temps_web: N_("Je cherche une estimation sur le web"),
  proposer_temps_trajet: N_("Je prépare la durée pour la table"),
  proposer_course: N_("Je prépare la course"),
  proposer_import_brochure: N_("Je prépare l'import de la brochure"),
  lire_reglages: N_("Je lis les réglages"),
  lire_outil: N_("Je regarde comment l'outil est réglé"),
  proposer_type_partenaire: N_("Je prépare le réglage"),
  proposer_genre_service: N_("Je prépare le réglage"),
  proposer_champ: N_("Je prépare le réglage"),
  proposer_voucher: N_("Je prépare le voucher"),
  proposer_automatisme: N_("Je prépare l'automatisme"),
  proposer_saison: N_("Je prépare la période de prix"),
  proposer_reglage: N_("Je prépare le réglage"),
  proposer_amelioration: N_("Je prépare la demande d'amélioration"),
  chercher_conversations: N_("Je cherche dans WhatsApp"),
  lire_conversation: N_("Je lis la conversation WhatsApp"),
  a_faire_whatsapp: N_("Je regarde ce qui attend dans WhatsApp"),
  trouver_vouchers: N_("Je cherche les vouchers"),
  banque_mouvements: N_("Je lis le relevé de la Banque"),
  banque_mouvement: N_("Je regarde ce mouvement de la Banque"),
  banque_fiches_possibles: N_("Je cherche les fiches que ce montant pourrait régler"),
  banque_nets_sortis: N_("Je compare les nets sortis en banque"),
  banque_preparer_classement: N_("Je prépare le classement"),
  retenir: N_("Je le note pour les prochaines fois"),
};

const disponible = () => agentActif(reglages()) && peut("partenaires.lire") && peut("dossiers.ecrire");

// ---- Écran -----------------------------------------------------------------------------------------------------------------------

// Le suivi du défilement du fil affiché (fil-defilement.mjs) : un seul à la fois, arrêté quand l'écran est refait.
let suiviAgent = null;
// L'Assistant en équipe en direct (migration 133) : un seul abonnement à la fois, arrêté quand l'écran est refait ou quitté.
let arretDirectAgent = null;
// L'état des cartes pendant la visite, par id de carte (unique) : gardé hors de l'écran (29.11.2026). Revenir sur la conversation, en ouvrir
// une autre ou un écran refait par la synchronisation ne perdent plus un motif, une validation en cours, un lieu tapé sur la carte, une
// quantité, une entreprise corrigée d'un tap ni une réponse au client retouchée.
// Ce qu'une validation a créé pendant cette visite (dossier, course) : la carte validée montre ensuite le voucher et le message.
const resultats = new Map();
// Le motif d'une carte qui n'a pas pu être enregistrée d'un geste, avec l'entreprise où la passer s'il y a lieu.
const motifs = new Map();
// Cartes en cours de validation (INV-2026-046 et 047, 23.11.2026 : un second tap pendant les 4 secondes d'enregistrement a créé un second
// dossier). Un second geste sur la même carte ne relance rien, même depuis un écran refait ; la base, elle, ne laisse prendre une carte
// qu'une fois (migration 120).
const enValidation = new Set();
// Les cartes d'argent (agent-argent.mjs) : chargées à la première carte de la discussion, jamais pour les autres.
let moduleArgent = null;
// Les cartes d'annulation, d'avis de météo et de rappels, et le « Défaire » des cartes hors argent (refonte du 06.12.2026) : un seul module, chargé à la première carte de ce genre.
let groupesEcran = null;
const GENRES_GROUPES = ["annulation", "meteo", "rappels"];
// Les cartes qui réparent après validation (lot D), chargées à la demande (views/agent-corrections.mjs).
const GENRES_CORRECTION = ["correction", "rattachement", "fusion_clients"];
const chargerGroupes = () => groupesEcran || import("./agent-cartes-groupes.mjs").then((x) => (groupesEcran = x));
// Les cartes qui règlent l'outil, et « Annuler » sous toute carte de réglage (views/agent-cartes-outil.mjs), chargées à la demande.
let outilEcran = null;
const chargerOutil = () => outilEcran || import("./agent-cartes-outil.mjs").then((x) => x.preparer().then(() => (outilEcran = x)));
// Cartes qui ont déjà enregistré quelque chose (relecture de la PR 337) : notées dès la création, dans l'écran et dans l'onglet
// (sessionStorage), avant même que la base les dise validées. Un nouveau tap ne refait jamais rien : il ne fait que noter la carte validée.
const cartesFaites = new Set();
// Espace unifié : l'entreprise d'un service corrigée d'un tap avant de valider (carte -> { index du service: { id, slug } }).
const corrections = new Map();
// Les lieux remplis sur la carte par la personne (relecture de la PR 332) : carte -> index du service -> { lieu_pickup, vers }.
const lieuxSaisis = new Map();
// La quantité d'une option par personne changée sur la carte (relecture de la PR 359, N5) : carte -> « service:option » -> quantité.
const qtesSaisies = new Map();
// Les textes retouchés sur une carte (réponse au client, demande d'amélioration) : « carte » ou « carte:champ » -> texte.
const textesSaisis = new Map();
// Un échec qui laisse le message à renvoyer : ni une coupure (la fonction continue), ni un message déjà reçu par le serveur (migration 141).
const echecReel = (r) => !!r && !!r.erreur && !["coupure", "deja_recu"].includes(r.erreur);
// L'identifiant d'envoi d'un message (migration 141) : tiré ici, gardé pour un renvoi du même texte.
const nouvelEnvoi = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)));
// L'écran Assistant affiché : une validation finie dans un écran qu'on a quitté le prévient (la carte se redessine, le fil se relit).
let vueActive = null;
// L'entrée « Ce que l'Assistant a fait » du menu Plus (coque, refonte du 06.12.2026) : elle paraît seulement si cet objet existe. Posé ici, donc dès que l'Assistant a été ouvert une fois.
if (typeof window !== "undefined") window.G_ASSISTANT_HISTORIQUE = { href: "#/agent/historique" };
// Téléphone : la personne a choisi la liste des conversations (« Conversations ») ; gardé pour la visite.
let listeChoisie = false;

export async function vueAgent(idOuvert = "") {
  if (vueActive) vueActive.quitter();
  if (arretDirectAgent) (arretDirectAgent(), (arretDirectAgent = null));
  if (!disponible()) {
    const racine = h("div", { "data-titre": tr("Assistant") });
    racine.append(
      h("h1", null, tr("Assistant")),
      h("div", { class: "vide" }, h("p", null, peut("dossiers.ecrire") ? tr("L'assistant n'est pas allumé pour cette entreprise.") : tr("Votre rôle ne permet pas d'utiliser l'assistant ici.")), peut("reglages.ecrire") ? h("a", { href: "#/reglages" }, tr("Ouvrir les réglages")) : null)
    );
    return racine;
  }
  // « Ce que l'Assistant a fait » : l'écran des cartes validées, chargé à la demande (il prête enregistrerReservation pour défaire une modification).
  if (idOuvert === "historique") return (await import("./agent-historique.mjs")).vueHistorique({ enregistrerReservation });

  const racine = h("div", { class: "agent", "data-titre": tr("Assistant"), "data-large": "1" });
  // Conversations et demandes d'amélioration (administratrices) lues ensemble.
  // Espace unifié (migration 63) : pour qui travaille dans Secret et Taxi, les conversations des deux entreprises, chacune avec son badge.
  const unifie = espaceUnifie({ entites: entitesAccessibles(), activeId: etat.entiteId, permissionsDe, agentActif: (id) => agentActif(reglagesDe(id)) });
  // L'Assistant en équipe (migration 133) : l'administration de l'entreprise voit les conversations de toute l'équipe (la base les rend,
  // l'écran les filtre) et y écrit comme la propriétaire. « Les miennes » reste la liste d'avant ; le choix est gardé dans le navigateur.
  const moi = (etat.moi && etat.moi.user_id) || "";
  const equipeDans = (id) => voitEquipe(permissionsDe(id), voitToutDans(id));
  const avecEquipe = equipeDans(etat.entiteId) || (!!unifie && equipeDans(unifie.autre.id));
  let filtreEquipe = "miennes";
  try {
    filtreEquipe = filtreLu(localStorage.getItem(CLE_FILTRE_EQUIPE));
  } catch {
    // stockage refusé : « Les miennes »
  }
  // Les prénoms se lisent pour tout le monde (equipe_de, ouverte à chaque membre) : Nani voit « écrit par Jérémy » dans sa conversation.
  const lireEquipe = (id) => (etat.store.equipe ? etat.store.equipe(id).catch(() => []) : Promise.resolve([]));
  const [convLues, ameliorationsLues, convAutre, equipeLue, equipeAutreLue] = await Promise.all([etat.store.agentConversations(etat.entiteId), estAdmin() ? etat.store.ameliorations(etat.entiteId) : null, unifie ? etat.store.agentConversations(unifie.autre.id).catch(() => null) : null, lireEquipe(etat.entiteId), unifie ? lireEquipe(unifie.autre.id) : []]);
  let conversations = convLues ?? null;
  let conversationsAutre = convAutre || [];
  // Les prénoms de l'équipe (equipe_de), des deux entreprises en espace unifié : la propriétaire d'une conversation, l'auteur d'un message.
  const equipe = [...(equipeLue || []), ...(equipeAutreLue || [])];
  // Une personne absente de la liste de l'équipe (compte retiré, autre organisation) : jamais un nom deviné.
  const optsEquipe = { moi, equipe, inconnue: tr("une personne de l'équipe") };
  let attente = new Map();
  let archives = false;
  const rafraichirAttente = async () => {
    const lignes = await etat.store.agentAttente(etat.entiteId);
    attente = new Map();
    for (const l of lignes) attente.set(l.conversation_id, (attente.get(l.conversation_id) || 0) + 1);
  };
  await rafraichirAttente();

  const colonneListe = h("section", { class: "agent-liste", "aria-label": tr("Conversations") });
  const colonneFil = h("section", { class: "agent-fil", "aria-live": "off" });
  racine.append(colonneListe, colonneFil);
  // Le titre montré : le nom du client dès qu'il est connu (lot 2, design n° 9). Le client du dossier relié, lu dans les dossiers chargés.
  const clientDuDossier = (id) => {
    const d = id ? (etat.brut.dossiers || []).find((x) => x.id === id) : null;
    return d ? (etat.brut.clients || []).find((x) => x.id === d.client_id) || null : null;
  };
  const titreDe = (c) => titreConversation(c, { client: clientDuDossier(c.dossier_id) });
  const refDe = (c) => ((c.dossier_id && (etat.brut.dossiers || []).find((x) => x.id === c.dossier_id)) || {}).ref || "";
  let recherche = "";
  const champRecherche = h("input", { type: "search", class: "agent-recherche", placeholder: tr("Client, dossier ou mot"), "aria-label": tr("Chercher une conversation"), autocomplete: "off", enterkeyhint: "search" });
  // AS-06 : la recherche lit aussi les messages et les cartes, en base (migration 145, par la fonction « agent »), 300 ms après la frappe,
  // dès 3 caractères ; le titre, le client et le dossier se filtrent tout de suite. Une réponse plus ancienne que la frappe est ignorée.
  let trouves = new Map(); // id de conversation → extrait
  let rechercheServeur = 0;
  let minuteurRecherche = null;
  const redessinerRecherche = () => {
    const liste = colonneListe.querySelector(".agent-conversations, .agent-liste-vide");
    if (liste) liste.replaceWith(listeDessinee());
  };
  async function chercherEnBase(q) {
    const moiAussi = ++rechercheServeur;
    if (etat.store.mode !== "supabase" || q.length < 3) return void ((trouves = new Map()), redessinerRecherche());
    const ids = [etat.entiteId, ...(unifie ? [unifie.autre.id] : [])];
    const lus = new Map();
    await Promise.all(
      ids.map((id) =>
        etat.store
          .agentEnvoyer({ entite_id: id, chercher: q }, (ev) => {
            if (ev && ev.t === "resultats") for (const r of ev.resultats || []) if (r && r.conversation_id && !lus.has(r.conversation_id)) lus.set(r.conversation_id, String(r.extrait || ""));
          })
          .catch(() => null)
      )
    );
    if (moiAussi !== rechercheServeur || champRecherche.value.trim() !== q) return;
    trouves = lus;
    redessinerRecherche();
  }
  champRecherche.addEventListener("input", () => {
    // Les résultats du mot précédent ne se mêlent pas au nouveau.
    if (champRecherche.value.trim() !== recherche.trim()) trouves = new Map();
    recherche = champRecherche.value;
    redessinerRecherche();
    clearTimeout(minuteurRecherche);
    minuteurRecherche = setTimeout(() => chercherEnBase(recherche.trim()), 300);
  });
  racine.classList.toggle("avec-fil", !!idOuvert);

  // ---- Liste ----------------------------------------------------------------------------------------------------------------------
  function listeDessinee() {
    const vues = (liste, id) => conversationsFiltrees(liste, { moi, filtre: filtreEquipe, equipe: equipeDans(id) });
    const propres = conversations ? listeConversations(vues(conversations, etat.entiteId), { enAttente: attente, archives }) : [];
    const toutes = unifie ? conversationsDesDeux([{ entite: unifie.active, conversations: propres }, { entite: unifie.autre, conversations: listeConversations(vues(conversationsAutre, unifie.autre.id), { archives }) }]) : propres;
    const locales = chercherConversations(toutes, recherche, (c) => `${titreDe(c)} ${c.titre || ""} ${c.apercu || ""} ${refDe(c)}`);
    const q = recherche.trim();
    const liste = q && trouves.size ? toutes.filter((c) => locales.includes(c) || trouves.has(c.id)) : locales;
    const extraitDe = (c) => (q && trouves.has(c.id) ? trouves.get(c.id) : "");
    // Une conversation de l'autre entreprise : on y passe (entreprise active), puis elle s'ouvre. La ligne touchée se marque tout de suite.
    // Une conversation de la même entreprise s'ouvre sur place (29.11.2026) : plus de reconstruction de tout l'écran ni de ses lectures
    // (liste, équipe, attente) à chaque tap ; le fil gardé s'affiche tout de suite. L'adresse suit (le bouton retour ramène à la liste).
    // Un clic avec Cmd ou Ctrl (nouvel onglet) reste celui du navigateur.
    const allerA = (c) => (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
      for (const a of colonneListe.querySelectorAll(".agent-conv[aria-current]")) a.removeAttribute("aria-current");
      e.currentTarget.setAttribute("aria-current", "page");
      e.preventDefault();
      if (unifie && c.entite_id !== etat.entiteId) {
        // Le changement d'entreprise refait l'écran : la conversation quittée garde d'abord sa position et ses pièces.
        sauverConversation();
        changerEntite(c.entite_id, { naviguer: false });
        naviguer(`#/agent/${c.id}`);
        return;
      }
      if (c.id === idOuvert && racine.classList.contains("avec-fil")) return;
      // Une adresse de plus seulement en venant de la liste (le retour y ramène) ; d'une conversation à l'autre, l'adresse est remplacée
      // (la flèche retour ramène toujours à la liste, jamais à la conversation d'avant).
      if (racine.classList.contains("avec-fil")) history.replaceState(null, "", `#/agent/${c.id}`);
      else (history.pushState(null, "", `#/agent/${c.id}`), (adressePoussee = true));
      ouvrir(c.id);
    };
    if (conversations === null) return h("p", { class: "aide agent-liste-vide" }, erreurTexte("migration_manquante"));
    if (!liste.length) return h("p", { class: "aide agent-liste-vide" }, recherche.trim() ? tr("Aucune conversation pour « {q} ».", { q: recherche.trim() }) : archives ? tr("Aucune conversation archivée.") : filtreEquipe === "equipe" && avecEquipe ? tr("Aucune conversation dans l'équipe.") : tr("Aucune conversation. Commencez par une demande de client : une conversation par client garde tout en ordre."));
    // Liste à clé (29.11.2026) : une ligne inchangée garde son nœud ; un signal en direct, une réponse finie ou une recherche ne refont que
    // les lignes qui changent, sans vider la colonne (plus de saut du défilement de la liste).
    const presentes = new Set();
    const lis = liste.map((c) => {
      const proprio = aMoi(c, moi) ? "" : proprietaireAffichee(c, optsEquipe);
      const extrait = extraitDe(c);
      const sig = JSON.stringify([titreDe(c), quand(c.maj_le, { langue: langueActive() }), c.apercu || "", c.attente || 0, c.id === idOuvert, c.entite_id || "", c.entreprise || "", proprio, c.whatsapp_conversation_id || "", !!unifie, extrait, extrait ? q : ""]);
      presentes.add(c.id);
      const l = lignesListe.get(c.id);
      if (l && l.sig === sig) {
        l.lien.onclick = allerA(c);
        return l.li;
      }
      const lien = h(
        "a",
        { href: `#/agent/${c.id}`, class: "agent-conv", "aria-current": c.id === idOuvert ? "page" : null, onclick: allerA(c) },
        h("span", { class: "agent-conv-ligne" }, h("strong", null, titreDe(c) || tr("Nouvelle conversation")), h("time", { datetime: c.maj_le }, quand(c.maj_le, { langue: langueActive() }))),
        unifie || c.whatsapp_conversation_id || !aMoi(c, moi)
          ? h(
              "span",
              { class: "agent-conv-marques" },
              unifie ? h("span", { class: `agent-conv-entreprise ${marqueUnifiee(entitesAccessibles().find((x) => x.id === c.entite_id)) || ""}` }, c.entreprise) : null,
              // « Toute l'équipe » : le prénom de la propriétaire (migration 133).
              proprio ? h("span", { class: "agent-conv-proprio", title: tr("Conversation de {prenom}", { prenom: proprio }) }, proprio) : null,
              c.whatsapp_conversation_id ? h("span", { class: "agent-conv-wa" }, icone("whatsapp", 14), tr("WhatsApp")) : null
            )
          : null,
        h("span", { class: "agent-conv-ligne" }, h("span", { class: "agent-conv-apercu" }, ...(extrait ? morceauxSurlignes(extrait, q).map((m) => (m.trouve ? h("mark", null, m.texte) : m.texte)) : [c.apercu || ""])), c.attente ? h("span", { class: "agent-pastille", "aria-label": pluriel(c.attente, N_("{n} proposition à valider"), N_("{n} propositions à valider")) }, c.attente) : null)
      );
      const li = h("li", null, lien);
      lignesListe.set(c.id, { sig, li, lien });
      return li;
    });
    for (const k of [...lignesListe.keys()]) if (!presentes.has(k)) lignesListe.delete(k);
    placerEnfants(listeUl, lis);
    return listeUl;
  }
  const listeUl = h("ul", { class: "agent-conversations" });
  const lignesListe = new Map();
  // « Nouvelle » touché : la question venue de WhatsApp gardée pour la visite est oubliée (ouvrir la lit et la remet à faux).
  let nouvelleDemandee = false;
  // Maquette D : l'en-tête de section au-dessus des deux colonnes, « Historique » (ce que l'Assistant a fait) et « Nouvelle » à droite ; au
  // téléphone, « Conversations » ramène à la liste quand une conversation est ouverte.
  const historique = window.G_ASSISTANT_HISTORIQUE && window.G_ASSISTANT_HISTORIQUE.href;
  const teteListe = null;
  racine.prepend(
    enteteSection({
      titre: tr("Assistant"),
      droite: [
        historique ? h("a", { class: "bouton secondaire petit agent-historique-lien", href: historique, "aria-label": tr("Ce que l'Assistant a fait"), title: tr("Ce que l'Assistant a fait") }, icone("journal", 16), h("span", null, tr("Historique"))) : null,
        h("button", { class: "secondaire petit agent-vers-liste", type: "button", onclick: () => ((listeChoisie = true), fermer()) }, tr("Conversations")),
        h("button", { class: "principal petit agent-nouvelle", type: "button", "aria-label": tr("Nouvelle"), onclick: () => ((nouvelleDemandee = true), ouvrir("")) }, icone("ajouter", 18), h("span", null, tr("Nouvelle"))),
      ],
    })
  );
  function dessinerListe() {
    // La recherche dès deux conversations (design n° 9). La colonne n'est jamais vidée : ses enfants sont replacés (défilement gardé).
    // AS-06 : dès une conversation (la recherche lit aussi les messages).
    const avecRecherche = !!conversations && conversations.length + conversationsAutre.length > 0;
    placerEnfants(colonneListe, [
      teteListe,
      filtreEquipeDessine(),
      avecRecherche ? champRecherche : null,
      listeDessinee(),
      conversations && conversations.some((c) => c.statut === "archivee") ? h("button", { class: "lien agent-archives", type: "button", onclick: () => ((archives = !archives), dessinerListe()) }, archives ? tr("Conversations ouvertes") : tr("Conversations archivées")) : null,
      blocAmeliorations(),
    ].filter(Boolean));
  }

  // « Les miennes / Toute l'équipe » (migration 133), seulement pour l'administration. Deux boutons de 44 px, l'état gardé au retour.
  function filtreEquipeDessine() {
    if (!avecEquipe) return null;
    const choisir = (f) => {
      if (f === filtreEquipe) return;
      filtreEquipe = f;
      try {
        localStorage.setItem(CLE_FILTRE_EQUIPE, f);
      } catch {
        // stockage refusé : le choix vaut pour cette visite
      }
      dessinerListe();
    };
    const bouton = (f, libelle) => h("button", { type: "button", class: "agent-filtre-bouton", "aria-pressed": filtreEquipe === f ? "true" : "false", onclick: () => choisir(f) }, libelle);
    return h("div", { class: "agent-filtre-equipe", role: "group", "aria-label": tr("Conversations à montrer") }, bouton("miennes", tr("Les miennes")), bouton("equipe", tr("Toute l'équipe")));
  }

  // Demandes d'amélioration de l'outil (administratrices) : leur statut, suivi sur GitHub par la fonction « rappels ».
  let ameliorations = ameliorationsLues ?? null;
  function blocAmeliorations() {
    if (!ameliorations || !ameliorations.length) return null;
    const liste = listeAmeliorations(ameliorations);
    const enCours = liste.filter((a) => ["envoyee", "pr_prete", "echec"].includes(a.statut)).length;
    return h(
      "details",
      { class: "agent-ameliorations", open: enCours ? true : null },
      h("summary", null, tr("Améliorations demandées"), enCours ? h("span", { class: "agent-pastille" }, enCours) : null),
      h(
        "ul",
        null,
        liste.slice(0, 20).map((a) =>
          h(
            "li",
            { class: `agent-amelioration ${a.statut}` },
            h("strong", null, a.titre),
            h("span", { class: "agent-conv-ligne" }, h("span", null, tr(STATUTS_AMELIORATION[a.statut] || N_("Envoyée, en préparation"))), h("time", { datetime: a.cree_le }, quand(a.cree_le, { langue: langueActive() }))),
            a.pr_url ? h("a", { href: a.pr_url, target: "_blank", rel: "noopener" }, tr("Voir la PR")) : a.issue_url ? h("a", { href: a.issue_url, target: "_blank", rel: "noopener" }, tr("Voir la demande")) : null
          )
        )
      )
    );
  }

  // ---- Fil ------------------------------------------------------------------------------------------------------------------------
  // Pièces jointes en préparation (images réduites) : un second appui n'envoie pas deux fois.
  let preparation = false;
  // La conversation a été ouverte depuis l'écran WhatsApp (« Créer le dossier ») : la flèche retour y ramène.
  let depuisWhatsAppEcran = false;
  // « Demander à l'assistant » depuis une conversation WhatsApp (PR B) : la question attend que la personne la tape ou la choisisse.
  // { whatsapp_conversation_id, entite_id, agent_conversation_id } ; null ailleurs.
  let questionWa = null;
  let conv = null; // la conversation ouverte (null : nouvelle)
  let fil = { messages: [], cartes: [] };
  // La clé de la conversation affichée pour ce qui est gardé hors de l'écran (agent-envois.mjs) : son id, ou « nouvelle ».
  const cleConv = () => (conv ? conv.id : NOUVELLE);
  const zoneFil = h("div", { class: "agent-messages" });
  const champ = h("textarea", { id: "agent-message", rows: 1, maxlength: 8000, "aria-label": tr("Message à l'assistant"), placeholder: tr("Écrire à l'assistant") });
  // Maquette D : « Envoyer » en toutes lettres ; « Arrêter » garde son carré.
  const envoyerBouton = h("button", { class: "principal agent-envoyer", type: "submit", "aria-label": tr("Envoyer") }, h("span", { class: "agent-envoyer-texte" }, tr("Envoyer")));
  // Pièces jointes : trombone à gauche du champ, vignettes au-dessus, dépôt sur toute la colonne, capture collée dans le champ.
  // Une pièce ajoutée ou retirée change l'état occupé de l'écran (majOccupe, défini plus bas, appelé hors de ce passage).
  const pieces = piecesSaisie({ change: () => setTimeout(() => (majOccupe(), majEtape()), 0) });
  // Un brouillon venu d'un autre appareil avec des pièces jointes : elles sont restées là-bas (seul le texte voyage).
  const noteBrouillon = h("p", { class: "aide agent-brouillon-note", role: "status", hidden: true });
  // « Arrêter » (AS-05) : le même bouton, pendant la réponse de cet onglet. Un carré plein, comme dans les assistants connus.
  const iconeArret = () => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(k, v);
    const r = document.createElementNS(ns, "rect");
    for (const [k, v] of Object.entries({ x: "6", y: "6", width: "12", height: "12", rx: "2", fill: "currentColor" })) r.setAttribute(k, v);
    svg.append(r);
    return svg;
  };
  const iconeEnvoi = envoyerBouton.firstChild;
  const iconeStop = iconeArret();
  let arretEnVol = false;
  async function arreter() {
    const e = vivant && vivant.envoi;
    const id = e && e.conversationId;
    if (!id || arretEnVol) return;
    arretEnVol = true;
    majEtape();
    let rep = null;
    const r = await etat.store.agentEnvoyer({ entite_id: etat.entiteId, conversation_id: id, arreter: true }, (ev) => ev && ev.t === "arret" && (rep = ev)).catch(() => null);
    arretEnVol = false;
    if (!r || r.erreur || !rep || rep.ok !== true) toast(rep && rep.raison === "pas_a_moi" ? tr("Seule la personne qui a lancé la réponse peut l'arrêter.") : rep && rep.raison === "rien_en_cours" ? tr("La réponse est déjà finie.") : tr("L'arrêt n'a pas pu être demandé : la réponse continue."), true);
    majEtape();
  }
  const formulaire = h("form", { class: "agent-saisie", onsubmit: (e) => (e.preventDefault(), envoyerBouton.dataset.arret ? arreter() : envoyer()) }, pieces.liste, pieces.erreur, noteBrouillon, pieces.entree, pieces.bouton, champ, envoyerBouton);
  // Hauteur de la saisie, pour placer les toasts au-dessus d'elle (app.css) : elle grandit avec le texte et les pièces jointes.
  if (typeof ResizeObserver === "function") new ResizeObserver(() => formulaire.isConnected && document.documentElement.style.setProperty("--saisie-h", `${formulaire.offsetHeight}px`)).observe(formulaire);
  pieces.attacher(colonneFil);
  pieces.coller(champ);
  const ajuster = () => {
    champ.style.height = "auto";
    champ.style.height = `${Math.min(champ.scrollHeight, 220)}px`;
    // AS-09 : le champ rempli par le code (exemple, brouillon repris, texte rendu) rallume aussi Envoyer.
    queueMicrotask(() => racine.isConnected && majEtape());
  };
  champ.addEventListener("input", ajuster);
  // AS-09 : le bouton suit le champ (et les pièces, ci-dessous) à chaque frappe.
  champ.addEventListener("input", () => majEtape());
  // Le brouillon de chaque conversation est gardé à chaque frappe (onglet compris) : il survit à un autre écran, une autre conversation, un
  // rechargement.
  // Brouillon partagé entre appareils (migration 142) : gardé dans l'onglet à chaque frappe, en base 800 ms après la dernière.
  const synchro = creerSynchro({ depot: depotDuMagasin(etat.store), entiteId: etat.entiteId, surConflit: (cle, c) => conflitBrouillon(cle, c) });
  // Une version tapée après celle-ci sur un autre appareil a gagné (même règle que WhatsApp, R371-10) : elle vient dans le champ s'il est
  // libre, le texte de cet appareil reste à un geste. Sous les doigts, rien ne bouge.
  function conflitBrouillon(cle, { texteIci, texteBase }) {
    if (cle !== cleConv() || !racine.isConnected || document.activeElement === champ || !String(texteIci || "").trim()) return;
    champ.value = texteBase;
    ajuster();
    noteBrouillon.replaceChildren(
      // Texte vide en base : le brouillon a été envoyé ou vidé ailleurs après la frappe d'ici (trace de la migration 142).
      texteBase ? tr("Ce brouillon a été modifié sur un autre appareil.") : tr("Ce brouillon a été envoyé ou vidé sur un autre appareil."),
      " ",
      h("button", { class: "lien", type: "button", onclick: () => ((noteBrouillon.hidden = true), (champ.value = texteIci), champ.dispatchEvent(new Event("input")), champ.focus()) }, tr("Remettre le texte de cet appareil"))
    );
    noteBrouillon.hidden = false;
  }
  champ.addEventListener("input", () => (synchro.taper(cleConv(), champ.value, { pieces: pieces.fichiers().length }), document.activeElement === champ && (noteBrouillon.hidden = true)));
  async function relireBrouillons() {
    const pris = await synchro.relire({ enFrappe: (cle) => cle === cleConv() && document.activeElement === champ, cles: [cleConv()] });
    const ici = pris.find((p) => p.cle === cleConv());
    if (!ici || document.activeElement === champ || !racine.isConnected) return;
    champ.value = ici.texte;
    ajuster();
    noteBrouillon.hidden = !ici.pieces;
    noteBrouillon.textContent = ici.pieces ? tr("Brouillon repris d'un autre appareil : ses pièces jointes ({n}) y sont restées.", { n: ici.pieces }) : "";
  }
  // Ordinateur : Entrée envoie, Maj+Entrée va à la ligne. Téléphone : Entrée va à la ligne, le bouton envoie.
  champ.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover: hover) and (pointer: fine)").matches) {
      e.preventDefault();
      envoyer();
    }
  });

  // La conversation quittée garde ses pièces jointes choisies et la position de lecture (agent-envois.mjs, memoire) ; son brouillon est gardé
  // à chaque frappe. Rien d'une conversation ne passe dans une autre.
  function sauverConversation() {
    synchro.vider(cleConv());
    const m = memoire(cleConv());
    m.pieces = pieces.fichiers();
    if (suiviAgent && suiviAgent.zone === zoneFil && zoneFil.isConnected && !suiviAgent.ctrl.arrete) m.lecture = suiviAgent.ctrl.colle ? null : suiviAgent.ctrl.instantane();
  }
  function restaurerSaisie() {
    champ.value = lireBrouillon(cleConv());
    noteBrouillon.hidden = true;
    // Le brouillon a pu changer sur un autre appareil : relu en base (sans jamais remplacer un texte en cours de frappe).
    relireBrouillons();
    pieces.vider();
    const m = memoire(cleConv());
    if (m.pieces.length) pieces.ajouter(m.pieces);
    ajuster();
    // AS-10 : sur ordinateur, le curseur dans le champ à l'ouverture d'une conversation (sur téléphone, le clavier ne s'ouvre pas tout seul).
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) requestAnimationFrame(placerCurseur);
  }
  // Pas encore dans la page (premier affichage) : à l'insertion (apresInsertion). Jamais par-dessus une fenêtre ouverte.
  let curseurEnAttente = false;
  function placerCurseur() {
    if (!racine.isConnected) return void (curseurEnAttente = true);
    curseurEnAttente = false;
    if (!document.querySelector(".modal-fond, dialog[open]")) champ.focus({ preventScroll: true });
  }
  // Passer d'une conversation à l'autre : le dernier fil lu s'affiche tout de suite (à la position où on l'a laissé), puis il est relu. Une
  // ouverture plus récente l'emporte sur une lecture plus lente (deux taps rapides n'affichent jamais le fil de la mauvaise conversation).
  let ouverture = 0;
  async function ouvrir(id, { question = null } = {}) {
    listeChoisie = false;
    sauverConversation();
    detacherVivant();
    const cetteOuverture = ++ouverture;
    depuisWhatsAppEcran = false;
    // La pastille de l'onglet tombe à l'ouverture de la conversation, sur tous les appareils (migration 143, si le magasin sait le faire).
    if (id && typeof etat.store.agentReponseVue === "function") (pastilleVue(id), etat.store.agentReponseVue(id).catch(() => {}));
    // Une question venue de WhatsApp reste attachée à sa conversation pour la visite (deux minutes) : rouverte par l'historique, elle
    // revient ; seul « Nouvelle » l'oublie.
    const mq = memoire(id || NOUVELLE);
    if (question) mq.questionWa = { question, le: Date.now() };
    else if (nouvelleDemandee) delete mq.questionWa;
    nouvelleDemandee = false;
    questionWa = question || (mq.questionWa && Date.now() - mq.questionWa.le < 120_000 ? mq.questionWa.question : null);
    if (id !== idOuvert) {
      idOuvert = id;
      history.replaceState(null, "", id ? `#/agent/${id}` : "#/agent/nouvelle");
    }
    racine.classList.add("avec-fil");
    // Une nouvelle conversation sans question venue de WhatsApp : au téléphone, l'en-tête de section suffit.
    racine.classList.toggle("fil-nouveau", !id && !questionWa);
    conv = id && conversations ? conversations.find((c) => c.id === id) || null : null;
    // Une conversation de l'équipe ouverte par un lien (#/agent/<id>, WhatsApp, fiche du dossier) : la liste passe sur « Toute l'équipe »
    // pour la montrer, sans changer le choix gardé.
    if (conv && !aMoi(conv, moi) && filtreEquipe !== "equipe") filtreEquipe = "equipe";
    fil = { messages: [], cartes: [] };
    restaurerSaisie();
    if (id && !conv) {
      dessinerFil({ forcer: true });
      zoneFil.replaceChildren(h("p", { class: "aide" }, erreurTexte("conversation_introuvable")));
      return;
    }
    let lecture = null;
    let dejaDessine = false;
    if (conv) {
      const m = memoire(conv.id);
      lecture = m.lecture;
      dessinerListe();
      if (m.fil) {
        fil = m.fil;
        dessinerFil(lecture ? { lecture } : { forcer: true });
        dejaDessine = true;
      } else {
        // Un squelette tient la place du fil pendant sa première lecture (lot 2, design n° 13).
        noeudsDe = null;
        placerEnfants(colonneFil, [enTete(), zoneFil, barreTout, formulaire]);
        zoneFil.replaceChildren(squelette(3, { cartes: false }));
      }
      const lu = await etat.store.agentFil(conv.id).catch(() => null);
      // (L'écran n'est pas encore dans la page à sa première ouverture : app.mjs l'y met après vueAgent.)
      if (cetteOuverture !== ouverture) return;
      if (lu) fil = m.fil = fusionnerFil(m.fil, lu);
    }
    dessinerListe();
    // Une réponse lancée dans cette conversation depuis cet onglet : reprise là où elle en est, ou ses erreurs si elle a fini entre-temps.
    const e = envoiDe(cleConv());
    if (e && !e.fini) attacher(e, { rejeu: true });
    else if (e && e.fini) montrerFin(e);
    dessinerFil(dejaDessine ? {} : lecture ? { lecture } : { forcer: true });
    // Message venu d'une autre entreprise (« Passer à … ») : il attend dans la zone de saisie, la personne l'envoie.
    // « Créer le dossier » ou « Mettre à jour le dossier » depuis l'écran WhatsApp (migration 61) : la demande part aussitôt, la fonction lit
    // elle-même l'échange (texte, photos, PDF). Seulement dans l'entreprise de la conversation, une seule fois, dans la conversation déjà
    // liée quand l'écran l'a désignée (une seule discussion par conversation WhatsApp, 22.11.2026).
    let depuisWhatsApp = null;
    let questionBoite = "";
    try {
      // La demande de l'écran WhatsApp est retirée à chaque lecture, qu'elle serve ou non (revue de sécurité de la PR 297) ; elle ne vaut que
      // deux minutes et pour la conversation ouverte (demandeAOuvrir).
      const brut = sessionStorage.getItem(CLE_DEMANDE_AGENT);
      sessionStorage.removeItem(CLE_DEMANDE_AGENT);
      const d = demandeAOuvrir(brut, { conv, entiteId: etat.entiteId });
      // « Demander à l'assistant » (PR B) : dans la nouvelle conversation, ou dans celle déjà liée à cette conversation WhatsApp.
      if (d && d.question) questionWa = d.question;
      // Rouverte par l'historique (retour puis avance) : la question lue plus tôt dans la visite revient, deux minutes au plus, pour cette
      // conversation seulement (jamais relue du stockage : la règle de la PR 297 reste).
      const gardee = memoire(cleConv()).questionWa;
      if (!questionWa && gardee && Date.now() - gardee.le < 120_000) questionWa = gardee.question;
      if (questionWa) memoire(cleConv()).questionWa = { question: questionWa, le: (gardee && gardee.question === questionWa && gardee.le) || Date.now() };
      if (d && d.dossier) depuisWhatsApp = d.dossier;
      const brutQ = sessionStorage.getItem(CLE_QUESTION_AGENT);
      sessionStorage.removeItem(CLE_QUESTION_AGENT);
      if (!conv) {
        const b = sessionStorage.getItem(CLE_BROUILLON);
        // Posée avant que l'écran soit dans la page : la hauteur de la zone se reprend à l'affichage suivant (texte coupé sur téléphone).
        if (b) (sessionStorage.removeItem(CLE_BROUILLON), (champ.value = [champ.value.trim(), b].filter(Boolean).join("\n\n")), champ.dispatchEvent(new Event("input")), requestAnimationFrame(ajuster));
        // La vue « À faire » de WhatsApp : sa question part au clic de la personne, une seule fois.
        questionBoite = questionBoiteAOuvrir(brutQ, { entiteId: etat.entiteId });
      }
    } catch {
      // stockage refusé
    }
    saisieQuestion();
    if (depuisWhatsApp) {
      depuisWhatsAppEcran = true;
      return void envoyer({ whatsapp: depuisWhatsApp });
    }
    if (questionWa) {
      depuisWhatsAppEcran = true;
      dessinerFil({ forcer: true });
    }
    if (questionBoite) return void envoyer({ texte: questionBoite });
    champ.focus({ preventScroll: true });
  }

  // Ouverte depuis la liste de cet écran (adresse poussée) : le retour revient à l'entrée d'avant, sans en laisser une en double.
  let adressePoussee = false;
  function fermer() {
    if (adressePoussee) {
      // L'entrée d'avant est la liste : le retour du navigateur y ramène (racine.naviguer, ou l'écran refait sans le routeur neuf).
      sauverConversation();
      adressePoussee = false;
      return void history.back();
    }
    montrerListe();
    history.replaceState(null, "", "#/agent");
  }
  function montrerListe() {
    sauverConversation();
    // La conversation est quittée : sa position et ses pièces sont gardées ; la liste qui s'affiche ne les écrase plus (téléphone, où la
    // page défile). La réponse en cours continue hors de l'écran et se reprend à la réouverture.
    detacherVivant();
    conv = null;
    fil = { messages: [], cartes: [] };
    restaurerSaisie();
    idOuvert = "";
    racine.classList.remove("avec-fil");
    dessinerListe();
    // Sur ordinateur, la colonne du fil reste visible : elle montre une nouvelle conversation, plus le fil quitté (ou supprimé). Sur téléphone
    // elle est cachée : rien n'est redessiné (la liste ne défile pas).
    if (colonneFil.isConnected && getComputedStyle(colonneFil).display !== "none") dessinerFil({ forcer: true });
  }

  // La conversation WhatsApp liée (migration 61) ou en attente de la première question (PR B), et son lien, construit par lienWhatsApp
  // (identifiants contrôlés) : jamais une adresse libre.
  const waLiee = () => (conv && conv.whatsapp_conversation_id) || (questionWa && questionWa.whatsapp_conversation_id) || "";
  const lienWaLiee = () => {
    const id = waLiee();
    const wc = id ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === id) : null;
    return lienBoiteWhatsApp({ conversation: id, entite: (wc && wc.entite_id) || "" });
  };
  // Le nom d'une conversation WhatsApp chargée pour la personne (migration 70 : le nom saisi par Nani d'abord), ou "".
  const nomWa = (id) => {
    const wc = id ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === id) : null;
    return wc ? nomConversation(wc, wc.client_id ? (etat.brut.clients || []).find((x) => x.id === wc.client_id) || null : null) : "";
  };
  const nomWaLiee = () => nomWa(waLiee());
  // Le numéro complet de la conversation WhatsApp liée (26.11.2026) : on sait toujours avec qui l'Assistant travaille.
  const numeroWaLiee = () => {
    const id = waLiee();
    const wc = id ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === id) : null;
    return wc && wc.telephone ? numeroAffiche(wc.telephone) : "";
  };
  function enTete() {
    const dossier = conv && conv.dossier_id ? etat.db.dossiers.find((d) => d.id === conv.dossier_id) : null;
    const lienWa = waLiee() ? lienWaLiee() : "";
    return h(
      "header",
      { class: "agent-fil-tete" },
      // Venue de WhatsApp, la flèche y ramène (design n° 4) ; sinon, à la liste.
      lienWa && depuisWhatsAppEcran
        ? h("a", { class: "bouton-icone lien agent-retour", href: lienWa, "aria-label": tr("Retour à la conversation WhatsApp") }, icone("retour", 22))
        : h("button", { class: "bouton-icone agent-retour", type: "button", onclick: fermer, "aria-label": tr("Retour aux conversations") }, icone("retour", 22)),
      h(
        "div",
        { class: "agent-fil-titre" },
        h("h2", null, conv ? titreDe(conv) : questionWa ? nomWaLiee() || tr("Nouvelle conversation") : tr("Nouvelle conversation")),
        conv && !aMoi(conv, moi) ? h("p", { class: "agent-fil-proprio" }, tr("Conversation de {prenom} : vous écrivez à sa place, chaque message garde votre nom.", { prenom: proprietaireAffichee(conv, optsEquipe) })) : null,
        dossier || lienWa
          ? h(
              "p",
              { class: "agent-fil-liens" },
              dossier ? h("a", { class: "agent-dossier", href: `#/dossier/${dossier.id}` }, tr("Dossier {ref}", { ref: dossier.ref })) : null,
              // Liée à WhatsApp (design n° 4, PR B) : un lien pour revenir à la conversation du client.
              lienWa ? h("a", { class: "agent-dossier", href: lienWa }, icone("whatsapp", 14), nomWaLiee() ? tr("Voir la conversation WhatsApp de {nom}", { nom: nomWaLiee() }) : tr("Voir la conversation WhatsApp")) : null,
              lienWa && numeroWaLiee() ? h("span", { class: "agent-wa-numero" }, numeroWaLiee()) : null
            )
          : null
      ),
      conv ? h("button", { class: "bouton-icone secondaire", type: "button", onclick: menuConversation, "aria-label": tr("Options de la conversation"), "aria-haspopup": "menu", "aria-expanded": "false" }, icone("ellipsis", 20)) : null
    );
  }

  let fermerMenu = null;
  function menuConversation(e) {
    const bouton = e && e.currentTarget;
    // Un second appui sur « … » ferme le menu ouvert (jamais deux menus ni deux jeux d'écouteurs).
    if (bouton && bouton.getAttribute("aria-expanded") === "true" && fermerMenu) return void (fermerMenu(), (fermerMenu = null));
    const ouvrirMenu = (titre, contenu, opts) => (bouton && menuAncrePossible() ? menuAncre(bouton, titre, contenu) : modal(titre, contenu, opts));
    const ferme = (fermerMenu = ouvrirMenu(
      tr("Conversation"),
      h(
        "div",
        { class: "agent-menu" },
        h("button", { class: "secondaire", type: "button", onclick: () => (ferme(), renommer()) }, tr("Renommer")),
        h("button", { class: "secondaire", type: "button", onclick: () => (ferme(), relier()) }, conv.dossier_id ? tr("Changer le dossier relié") : tr("Relier à un dossier")),
        h("button", { class: "secondaire", type: "button", onclick: () => (ferme(), archiver()) }, conv.statut === "archivee" ? tr("Rouvrir") : tr("Archiver")),
        h("button", { class: "danger", type: "button", onclick: () => (ferme(), supprimer()) }, tr("Supprimer"))
      ),
      { feuille: true, protege: false }
    ));
  }
  async function majConv(patch) {
    const c = await etat.store.agentMajConversation(conv.id, patch);
    conversations = conversations.map((x) => (x.id === c.id ? { ...x, ...c } : x));
    conv = conversations.find((x) => x.id === c.id);
    dessinerListe();
    dessinerFil();
  }
  function renommer() {
    const champTitre = h("input", { id: "agent-titre", value: conv.titre, maxlength: 120 });
    const ferme = modal(tr("Renommer"), h("form", { onsubmit: async (e) => (e.preventDefault(), await majConv({ titre: champTitre.value.trim().slice(0, 120) || conv.titre }), ferme()) }, h("label", { for: "agent-titre" }, tr("Titre")), champTitre, h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))), { protege: false });
  }
  function relier() {
    const recherche = h("input", { id: "agent-dossier-q", type: "search", placeholder: tr("Référence ou nom du client"), autocomplete: "off" });
    const liste = h("ul", { class: "agent-choix-dossier" });
    const nomClient = (d) => {
      const c = etat.db.clients.find((x) => x.id === d.client_id);
      return c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "";
    };
    const dessiner = () => {
      const q = recherche.value.trim().toLowerCase();
      const trouves = etat.db.dossiers.filter((d) => !q || `${d.ref} ${nomClient(d)}`.toLowerCase().includes(q)).sort((a, b) => String(b.date_depart || "").localeCompare(String(a.date_depart || ""))).slice(0, 12);
      liste.replaceChildren(...trouves.map((d) => h("li", null, h("button", { class: "secondaire", type: "button", onclick: async () => (ferme(), await majConv({ dossier_id: d.id })) }, `${d.ref} ${nomClient(d)}`))));
    };
    recherche.addEventListener("input", dessiner);
    const ferme = modal(tr("Relier à un dossier"), h("div", null, h("label", { for: "agent-dossier-q" }, tr("Dossier")), recherche, liste, conv.dossier_id ? h("button", { class: "lien", type: "button", onclick: async () => (ferme(), await majConv({ dossier_id: null })) }, tr("Retirer le lien")) : null), { protege: false });
    dessiner();
  }
  const archiver = () => majConv({ statut: conv.statut === "archivee" ? "ouverte" : "archivee" });
  async function supprimer() {
    if (!(await confirmer(tr("Supprimer cette conversation et ses propositions ? Les dossiers déjà créés restent."), tr("Supprimer"), true))) return;
    await etat.store.agentSupprimerConversation(conv.id);
    conversations = conversations.filter((c) => c.id !== conv.id);
    fermer();
  }

  // Suggestions d'une conversation vide : des exemples de l'agence (exemple(), jamais un lieu écrit en dur).
  function suggestions() {
    const s = [
      tr("Course samedi : pickup à {hotel}, rendez-vous à {lieu} à 16:00, une heure d'attente, puis {aeroport}.", { hotel: exemple("hotel"), lieu: exemple("rendez_vous"), aeroport: exemple("aeroport") }),
      tr("Le client demande les horaires et les prix de ses trajets entre ses hôtels : je colle son message."),
      tr("Retrouve le dossier de ce client et propose de décaler son pickup."),
    ];
    // D10 : la phrase d'explication en clair la première fois, ensuite en infobulle (même règle que l'écran WhatsApp).
    // L'espace avant « ? » ne se coupe pas : un point d'interrogation seul sur sa ligne se lit mal.
    const liste = (x) => h("ul", { class: "agent-suggestions" }, x.map((q) => h("li", null, h("button", { class: "secondaire", type: "button", onclick: () => ((champ.value = q), ajuster(), champ.focus()) }, q.replace(/ \?$/, "\u00a0?")))));
    // Pour qui a les droits quelque part dans l'agence : les questions d'argent, avec le vrai mois.
    const argent = suggestionsArgent({ aujourdhui: aujourdhui(), entreprises: entitesAccessibles().map((e) => ({ permissions: permissionsDe(e.id), reglages: reglagesDe(e.id) })) });
    return h(
      "div",
      { class: "agent-vide" },
      argent.length ? [h("p", { class: "agent-vide-titre" }, tr("Argent et comptabilité, toutes les entreprises")), liste(argent)] : null,
      h("div", { class: "agent-vide-rang" }, argent.length ? h("p", { class: "agent-vide-titre" }, tr("Clients et courses")) : null, explication("agent-vide", tr("Une conversation par client. Écrivez la demande comme à une collègue, ou collez le message du client."), { balise: "p", classe: "" })),
      liste(s)
    );
  }

  // Les questions rapides sur la conversation WhatsApp (PR B) : un tap envoie la question. Dans une conversation déjà liée, une nouvelle
  // conversation sur ce contact reste possible.
  function questionsRapides() {
    if (!questionWa) return null;
    const nouvelle = conv ? h("button", { class: "lien agent-wa-nouvelle", type: "button", onclick: () => ouvrir("", { question: { ...questionWa, agent_conversation_id: null } }) }, tr("Nouvelle conversation sur ce contact")) : null;
    return h(
      "div",
      { class: "agent-vide agent-wa-questions" },
      h("p", null, icone("whatsapp", 16), " ", tr("Les derniers messages de la conversation sont joints. Posez votre question ou choisissez :")),
      // En lecture seule (entreprise que la personne n'administre pas), aucune carte : « Prépare les dossiers » n'est pas proposé.
      h("ul", { class: "agent-wa-rapides" }, questionsProposees(questionWa).map((q) => h("li", null, h("button", { class: "secondaire", type: "button", onclick: () => envoyer({ texte: tr(q) }) }, tr(q))))),
      questionWa.lecture_seule ? h("p", { class: "aide" }, tr("Lecture seule : l'assistant répond, sans proposer de dossier.")) : null,
      nouvelle
    );
  }
  // La zone de saisie pendant qu'une question WhatsApp attend (revue de sécurité de la PR 297) : pas de pièce jointe (la question part avec
  // l'échange, sans fichier) et QUESTION_MAX caractères au plus, avec un message clair à la limite. Sinon, la saisie habituelle.
  const avertissementLongueur = h("p", { class: "agent-joints-erreur agent-wa-longueur", role: "status" });
  function saisieQuestion() {
    const attente = !!questionWa;
    pieces.bloquer(attente ? tr("Pièces jointes indisponibles pour une question sur WhatsApp : la question part avec les derniers messages. Joignez les photos dans le message suivant.") : "");
    champ.maxLength = attente ? QUESTION_MAX : 8000;
    if (!attente) avertissementLongueur.textContent = "";
    else if (!avertissementLongueur.isConnected) pieces.erreur.after(avertissementLongueur);
    verifierLongueur();
  }
  function verifierLongueur() {
    avertissementLongueur.textContent = questionWa && champ.value.length >= QUESTION_MAX ? tr("Une question sur WhatsApp tient en {max} caractères au plus.", { max: QUESTION_MAX }) : "";
  }
  champ.addEventListener("input", verifierLongueur);
  // ---- Fil affiché par clés (29.11.2026, « l'Assistant n'est pas fluide ») ----------------------------------------------------------
  // Avant, chaque relecture (réponse finie, signal en direct, carte validée ailleurs) refaisait tout le fil : environ 2 000 nœuds pour une
  // conversation de 240 messages, un clignotement, une réponse au client retouchée remise à zéro. Chaque élément a maintenant une clé
  // (agent-envois.mjs, clesDuFil) et une signature : un élément inchangé garde son nœud, seul ce qui a changé est refait ou déplacé.
  let noeuds = new Map(); // clé -> nœud, pour la conversation affichée
  let noeudsDe = null; // la conversation de ces nœuds
  let corpsCourant = []; // les nœuds du fil gardé en base, dans l'ordre, du dernier dessin
  let teteCourante = null; // le bandeau « Passer à … » du dernier dessin
  // La position à prendre quand l'écran entre dans la page : la lecture gardée de la conversation, sinon le bas.
  let placementEnAttente = null;
  racine.apresInsertion = () => {
    if (curseurEnAttente) placerCurseur();
    const p = placementEnAttente;
    placementEnAttente = null;
    if (!zoneFil.isConnected) return;
    if (p && p.accueil) enHaut();
    else if (p && p.lecture) (suiviFil().observer(), suiviFil().garder(p.lecture));
    else descendre({ forcer: true });
  };
  // Ce qui, en plus de la base, change l'aspect d'un élément : une carte (sa validation en cours, son motif, le devis, le suivi d'une
  // amélioration, le dossier créé), le premier message d'une conversation WhatsApp (le nom du contact).
  function signature(it, i) {
    if (it.genre === "carte") {
      const c = it.carte;
      const r = c.statut === "validee" ? resultats.get(c.id) || dossiersDeLaCarte(c, { conv, dossiers: etat.brut.dossiers || [], cartes: fil.cartes }) : null;
      const m = motifs.get(c.id);
      return [GENRES_CORRECTION.includes(c.genre) ? `${JSON.stringify(c.resultat || null)}${!!correctionsEcran}` : c.genre === "argent" ? `${JSON.stringify(c.resultat || null)}${!!moduleArgent}${remplacee(c)}` : GENRES_GROUPES.includes(c.genre) ? `${JSON.stringify(c.resultat || null)}${!!groupesEcran}` : c.genre === "reglage" ? `${!!outilEcran}${outilEcran ? outilEcran.signatureOutil(c) : ""}` : "", signatureCarte(c), c.genre === "dossier" && c.statut === "proposee" ? `${marqueFil()}${dossierDepasse(c)}` : "", c.genre === "amelioration" ? JSON.stringify((ameliorations || []).find((a) => a.carte_id === c.id) || null) : "", r && r.dossier ? r.dossier.id : "", m ? `${m.motif}:${m.entreprise ? m.entreprise.id : ""}` : "", enValidation.has(c.id) ? "1" : ""].join("|");
    }
    if (it.genre === "personne") return [i === 0 && conv && conv.whatsapp_conversation_id ? `wa:${conv ? titreDe(conv) : ""}` : "", it.auteur || "", nomWaLiee()].join("|");
    if (it.genre === "pieces") return it.auteur || "";
    // Une carte de vouchers : la version et la langue des réservations citées (V3). Changer la langue dans la fenêtre d'envoi refait l'image de la carte.
    if (it.genre === "vouchers") return signatureCarteVouchers(it.vouchers, etat.brut.reservations);
    return "";
  }
  function noeudDe(it, i, cle) {
    const sig = signature(it, i);
    const ancien = noeuds.get(cle);
    if (ancien && ancien._sig === sig) return ancien;
    const n = element(it, i);
    n.dataset.message = cle;
    n._sig = sig;
    noeuds.set(cle, n);
    return n;
  }
  // `forcer` : à l'ouverture d'une conversation, le dernier message. `lecture` : la position gardée de cette conversation (on y revient).
  // Sinon (fil relu après une réponse, signal en direct), la position de la personne est gardée si elle lisait plus haut.
  function dessinerFil({ forcer = false, lecture = null } = {}) {
    const ici = cleConv();
    if (noeudsDe !== ici) ((noeuds = new Map()), (noeudsDe = ici));
    // L'écran n'est pas encore dans la page (app.mjs l'y met après vueAgent) : le défilement se place à l'insertion (apresInsertion).
    const horsPage = !racine.isConnected;
    const lisaitPlusHaut = lecture || (horsPage ? (!forcer && placementEnAttente && placementEnAttente.lecture) || null : !forcer && suiviAgent && suiviAgent.zone === zoneFil && zoneFil.isConnected && !suiviAgent.ctrl.arrete && !suiviAgent.ctrl.colle ? suiviAgent.ctrl.instantane() : null);
    const items = filDepuis(fil.messages, fil.cartes);
    const cles = clesDuFil(items);
    const gardees = new Set(cles);
    for (const k of [...noeuds.keys()]) if (!gardees.has(k) && !(vivant && vivant.noeuds.includes(noeuds.get(k)))) noeuds.delete(k);
    corpsCourant = items.length ? items.map((it, i) => noeudDe(it, i, cles[i])) : questionWa || vivant ? [] : [suggestions()];
    teteCourante = bandeauAutreEntreprise();
    placerFil();
    majToutValider();
    placerEnfants(colonneFil, [enTete(), zoneFil, barreTout, formulaire]);
    majEtape();
    // Une conversation vide se lit depuis le haut : les premières questions proposées, pas les dernières.
    const accueil = !items.length && !questionWa && !vivant;
    if (horsPage) return void (placementEnAttente = lisaitPlusHaut ? { lecture: lisaitPlusHaut } : accueil ? { accueil } : null);
    if (accueil) return enHaut();
    if (!lisaitPlusHaut) return descendre({ forcer: true });
    suiviFil().observer();
    suiviFil().garder(lisaitPlusHaut, { annoncer: !boutonNouveaux.hidden });
  }
  // Les enfants du fil, sans rien recalculer : la base (corpsCourant), puis la réponse en cours, puis les avis (erreur, réponse interrompue).
  function placerFil() {
    const vivants = vivant ? vivant.noeuds.filter((n) => !corpsCourant.includes(n)) : [];
    const enCoursIci = !!vivant || !!serveurEnCours();
    placerEnfants(zoneFil, [teteCourante, fil.plusAnciens && conv ? boutonPlusAnciens : null, ...corpsCourant, ...vivants, enCoursIci ? etapeNoeud : null, ...(vivant ? vivant.avis.map(noeudAvis) : []), ...avisDuFil(), questionsRapides(), boutonNouveaux].filter(Boolean));
  }
  // Une conversation de plus de 400 messages : les plus anciens se chargent à la demande, au-dessus, sans déplacer ce qu'on lit (l'élément
  // lu garde sa place, fil-defilement.mjs). Seulement quand le magasin le dit (plusAnciens).
  const boutonPlusAnciens = h("button", { class: "secondaire agent-plus-anciens", type: "button", onclick: () => chargerPlusAnciens() }, tr("Messages plus anciens"));
  async function chargerPlusAnciens() {
    if (!conv || !fil.messages.length || boutonPlusAnciens.disabled) return;
    const id = conv.id;
    boutonPlusAnciens.disabled = true;
    boutonPlusAnciens.setAttribute("aria-busy", "true");
    const r = await etat.store.agentFil(id, { avant: fil.messages[0].id }).catch(() => null);
    boutonPlusAnciens.disabled = false;
    boutonPlusAnciens.removeAttribute("aria-busy");
    if (!conv || conv.id !== id) return;
    if (!r) return void toast(erreurTexte("hors_ligne"), true);
    const connus = new Set(fil.messages.map((m) => m.id));
    fil = { ...fil, messages: [...(r.messages || []).filter((m) => !connus.has(m.id)), ...fil.messages], plusAnciens: !!r.plusAnciens };
    memoire(id).fil = fil;
    dessinerFil();
  }
  // Défilement (23.11.2026, fil-defilement.mjs) : le fil reste en bas pendant que les cartes et les images de voucher arrivent, tant que la
  // personne n'a pas fait défiler elle-même. Si elle lit plus haut, la réponse qui arrive ne la déplace pas : « Nouveaux messages ↓ ».
  const boutonNouveaux = h("button", { class: "agent-nouveaux", type: "button", hidden: true }, tr("Nouveaux messages"), h("span", { "aria-hidden": "true" }, " ↓"));
  const suiviFil = () => {
    // Un suivi arrêté (la zone a quitté la page un instant) est refait.
    if (!suiviAgent || suiviAgent.zone !== zoneFil || suiviAgent.ctrl.arrete) {
      if (suiviAgent) suiviAgent.ctrl.arreter();
      suiviAgent = { zone: zoneFil, ctrl: suivreFil(zoneFil, { bouton: boutonNouveaux }) };
    }
    return suiviAgent.ctrl;
  };
  const enHaut = () => {
    if (suiviAgent) suiviAgent.ctrl.arreter();
    zoneFil.scrollTop = 0;
    if (typeof window !== "undefined" && window.scrollTo) window.scrollTo(0, 0);
  };
  const descendre = ({ forcer = false } = {}) => {
    // Le bouton reste le dernier élément du fil (collé en bas de la zone sur bureau).
    if (boutonNouveaux.parentNode !== zoneFil || boutonNouveaux.nextSibling) zoneFil.append(boutonNouveaux);
    const ctrl = suiviFil();
    ctrl.observer();
    if (forcer || ctrl.colle) ctrl.bas();
    else boutonNouveaux.hidden = false;
  };

  // ---- Réponse en cours (agent-envois.mjs) ----------------------------------------------------------------------------------------
  // La réponse vit hors de l'écran : cet écran l'affiche quand il montre sa conversation (vivant), et la reprend là où elle en est quand on
  // revient (autre écran, autre conversation, onglet changé). Une réponse demandée ailleurs (autre onglet, autre appareil, ou dont le flux a
  // été coupé par la mise en veille de l'iPhone) se lit en base : la conversation est prise (reponse_en_cours) et son étape (migration 140).
  const etapeNoeud = h("p", { class: "agent-etape", role: "status" }, h("span", { class: "agent-point", "aria-hidden": "true" }), h("span", null, tr("L'assistant réfléchit")));
  let vivant = null; // { envoi, items, noeuds, bulle, texteBulle, avis, desabonner }
  const serveurEnCours = () => (conv && !vivant ? reponseEnCours(conv) : null);
  function detacherVivant() {
    if (vivant && vivant.desabonner) vivant.desabonner();
    vivant = null;
  }
  // Un élément arrivé pendant la réponse (texte d'un tour fini, frise, vouchers, carte) : même clé que celui que la base rendra à la fin, le
  // passage de l'un à l'autre ne redessine rien. `deja` : les clés déjà dans le fil (reprise après un retour), jamais affichées deux fois.
  // `animer` : une apparition douce (opacité et translation, 180 ms) ; jamais pour la bulle de texte qui devient définitive (déjà visible).
  function ajouterItemVivant(it, deja = null, animer = true) {
    const cle = clesDuFil([...filDepuis(fil.messages, fil.cartes), ...vivant.items, it]).pop();
    if (deja && deja.has(cle)) return;
    vivant.items.push(it);
    const connu = noeuds.has(cle);
    const n = noeudDe(it, -1, cle);
    if (animer && !connu) arrivee(n);
    vivant.noeuds.push(n);
  }
  // Un élément qui arrive pendant la réponse apparaît en douceur (styles : .agent-arrivee, opacité et translation, réduit si la personne
  // le demande). La classe part à la fin : un nœud déplacé ensuite ne rejoue jamais l'apparition.
  function arrivee(n) {
    n.classList.add("agent-arrivee");
    n.addEventListener("animationend", () => n.classList.remove("agent-arrivee"), { once: true });
    return n;
  }
  // Le texte arrive par petits morceaux (des dizaines par seconde) : la bulle se refait au plus une fois par image (requestAnimationFrame),
  // jamais une tâche longue pendant le flux. Onglet caché : rien n'est dessiné, le texte attend dans vivant.texteBulle.
  let imageBulle = 0;
  const parImage = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f) => setTimeout(f, 16);
  const annulerImage = typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : clearTimeout;
  function majBulle() {
    const neuve = !vivant.bulle;
    if (neuve) {
      vivant.bulle = arrivee(h("div", { class: "agent-bulle de-agent" }));
      vivant.noeuds.push(vivant.bulle);
    }
    if (imageBulle) return neuve;
    imageBulle = parImage(() => {
      imageBulle = 0;
      if (!vivant || !vivant.bulle) return;
      vivant.bulle.replaceChildren(...paragraphes(vivant.texteBulle));
      descendre();
    });
    return neuve;
  }
  // Le texte du tour est fini (outil, carte, fin) : la bulle devient l'élément définitif, avec « Pas bien ».
  function fermerBulle() {
    if (!vivant) return;
    const t = vivant.texteBulle.trim();
    if (imageBulle) (annulerImage(imageBulle), (imageBulle = 0));
    const bulle = vivant.bulle;
    vivant.bulle = null;
    vivant.texteBulle = "";
    if (!bulle) return;
    if (!t) return void (vivant.noeuds = vivant.noeuds.filter((n) => n !== bulle));
    // La bulle du flux devient l'élément définitif, à la même clé que celle que la base rendra : le même nœud, complété.
    const it = { genre: "agent", texte: t };
    const cle = clesDuFil([...filDepuis(fil.messages, fil.cartes), ...vivant.items, it]).pop();
    bulle.replaceChildren(...contenuAgent(t));
    bulle.dataset.message = cle;
    bulle._sig = signature(it, -1);
    noeuds.set(cle, bulle);
    vivant.items.push(it);
  }
  const itemDe = (ev) => (ev.t === "carte" ? { genre: "carte", carte: ev.carte } : ev.t === "planning" ? { genre: "planning", planning: ev.planning } : ev.t === "souvenir" ? { genre: "souvenir", souvenir: ev.souvenir } : { genre: "vouchers", vouchers: ev.vouchers });
  function noeudErreurFlux(ev) {
    if (ev.erreur === "credit_epuise") return h("div", { class: "agent-bulle de-agent agent-arret", role: "alert" }, h("p", null, erreurTexte(ev.erreur)));
    return h("p", { class: "agent-erreur", role: "alert" }, erreurTexte(ev.erreur), ev.detail ? h("small", { class: "agent-erreur-detail" }, ev.detail) : null);
  }
  // S'abonner à une réponse. `rejeu` : l'écran revient sur une réponse déjà commencée ; ce que la base a déjà gardé n'est pas remontré.
  function attacher(envoi, { rejeu = false, items = [], noeudsAvant = [] } = {}) {
    detacherVivant();
    vivant = { envoi, items: [...items], noeuds: [...noeudsAvant], bulle: null, texteBulle: "", avis: [], desabonner: null };
    if (rejeu) {
      const deja = new Set(clesDuFil(filDepuis(fil.messages, fil.cartes)));
      for (const ev of envoi.evenements) {
        if (estEvenementItem(ev)) ajouterItemVivant(itemDe(ev), deja);
        else if (ev.t === "erreur") vivant.avis.push({ flux: ev });
      }
      const dejaDit = filDepuis(fil.messages, []).filter((x) => x.genre === "agent").map((x) => x.texte);
      vivant.texteBulle = envoi.texte;
      if (envoi.texte.trim() && !dejaDit.includes(envoi.texte.trim())) majBulle();
      else vivant.texteBulle = "";
    }
    vivant.desabonner = suivreEnvoi(envoi, surEvenementVivant);
    majEtape();
  }
  function surEvenementVivant(ev, envoi) {
    if (!vivant || vivant.envoi !== envoi || !racine.isConnected) return;
    if (ev.t === "__fin") return void terminer(envoi);
    if (ev.t === "conversation") adopterConversation(ev);
    else if (ev.t === "etape") fermerBulle();
    else if (ev.t === "texte") {
      vivant.texteBulle += ev.delta || "";
      // Seule la première image d'une bulle la place dans le fil ; la suite se dessine par image (majBulle).
      if (!majBulle()) return;
    }
    else if (estEvenementItem(ev)) (fermerBulle(), ajouterItemVivant(itemDe(ev)));
    else if (ev.t === "erreur") (fermerBulle(), vivant.avis.push({ flux: ev }));
    majEtape();
    placerFil();
    if (ev.t === "carte") majToutValider();
    descendre();
  }
  // La conversation créée par la fonction (ou la discussion neuve qui remplace une discussion pleine) devient celle de l'écran.
  function adopterConversation(ev) {
    if (conv && conv.id === ev.id) return;
    const ancienne = conv;
    if (ev.remplace && ancienne && ev.remplace === ancienne.id) {
      conversations = (conversations || []).map((c) => (c.id === ev.remplace ? { ...c, statut: "archivee" } : c));
      toast(tr("La discussion était pleine : elle est archivée, une nouvelle reprend son résumé."));
    }
    const connue = (conversations || []).find((c) => c.id === ev.id);
    conv = connue || { id: ev.id, entite_id: etat.entiteId, titre: ev.titre, apercu: "", dossier_id: ev.dossier_id || null, statut: "ouverte", maj_le: new Date().toISOString(), whatsapp_conversation_id: ev.whatsapp_conversation_id || null, user_id: (ev.remplace && ancienne && ancienne.user_id) || moi };
    if (!connue) conversations = [conv, ...(conversations || [])];
    if (!ancienne || ev.remplace) (renommerMemoire(ancienne ? ancienne.id : NOUVELLE, ev.id), synchro.renommer(ancienne ? ancienne.id : NOUVELLE, ev.id));
    noeudsDe = ev.id;
    idOuvert = ev.id;
    racine.classList.remove("fil-nouveau");
    history.replaceState(null, "", `#/agent/${ev.id}`);
    colonneFil.querySelector(".agent-fil-tete")?.replaceWith(enTete());
    dessinerListe();
  }
  // L'écran est occupé (réponse de cet onglet, pièces jointes en préparation ou choisies, validation de carte) : app.mjs ne recharge pas
  // l'outil pour une nouvelle version et ne le redessine pas (saisieEnCours lit data-occupe sous #principal).
  function majOccupe() {
    racine.toggleAttribute("data-occupe", !!vivant || preparation || enValidation.size > 0 || pieces.fichiers().length > 0);
  }
  // L'étape affichée : celle de la réponse de cet onglet, sinon celle lue en base. Le bouton d'envoi attend la fin (double envoi impossible).
  let minuteurServeur = null;
  function majEtape() {
    const local = vivant ? vivant.envoi : null;
    const serveur = serveurEnCours();
    const libelle = local
      ? `${tr(ETAPES[local.etape] || N_("L'assistant réfléchit"))}…`
      : serveur && serveur.par && serveur.par !== moi
        ? tr("L'assistant répond à {prenom}…", { prenom: quiEst(serveur.par) })
        : serveur
          ? `${tr(ETAPES[conv.reponse_etape] || N_("L'assistant prépare sa réponse"))}…`
          : "";
    if (etapeNoeud.lastChild.textContent !== libelle) etapeNoeud.lastChild.textContent = libelle;
    const occupe = !!local || !!serveur || preparation;
    majOccupe();
    // Pendant la réponse de cet onglet, sur la vraie base : « Arrêter » (la démo ne sait pas arrêter sa réponse simulée).
    const arretPossible = !!local && local.conversationId && etat.store.mode === "supabase" && !preparation;
    if (arretPossible) envoyerBouton.dataset.arret = "1";
    else delete envoyerBouton.dataset.arret;
    const voulue = arretPossible ? iconeStop : iconeEnvoi;
    if (envoyerBouton.firstChild !== voulue) envoyerBouton.replaceChildren(voulue);
    envoyerBouton.setAttribute("aria-label", arretPossible ? tr("Arrêter la réponse") : tr("Envoyer"));
    // AS-09 : rien à envoyer (ni texte ni fichier) : le bouton le dit en se grisant.
    envoyerBouton.disabled = arretPossible ? arretEnVol : occupe || !(champ.value.trim() || pieces.fichiers().length || questionWa);
    if (occupe && !arretPossible) envoyerBouton.setAttribute("aria-busy", "true");
    else envoyerBouton.removeAttribute("aria-busy");
    // Une réponse lue en base : relue toutes les 4 s tant qu'elle travaille (le temps réel peut être coupé au retour de veille).
    clearTimeout(minuteurServeur);
    if (serveur && racine.isConnected) minuteurServeur = setTimeout(() => (document.visibilityState === "visible" ? relire() : majEtape()), 4000);
  }
  // Les avis sous le fil : les erreurs de la dernière réponse de cette conversation (gardées pour la visite), et une réponse interrompue
  // (la base garde le message, sans réponse) avec « Relancer ».
  // Les avis sont gardés comme données (memoire) et dessinés par cet écran : leur bouton (« Renvoyer », « Relancer ») agit toujours sur
  // l'écran affiché, jamais sur un écran quitté.
  const noeudsAvis = new WeakMap();
  function noeudAvis(a) {
    if (!noeudsAvis.has(a)) noeudsAvis.set(a, a.flux ? noeudErreurFlux(a.flux) : noeudErreurFin(a.fin));
    return noeudsAvis.get(a);
  }
  let reprise = null; // { de: id de conversation, noeud }
  // « Réessayer » sous la dernière réponse finie (AS-05, migration 144, décision de Jérémy du 29.11.2026 : la nouvelle réponse remplace
  // l'ancienne, ses cartes non validées sont écartées ; refusé par la base si une carte de cette réponse est validée). Pas en démonstration
  // (elle ne sait pas refaire une réponse), pas pendant une question WhatsApp.
  let reessai = null; // { de: id de conversation, n: nombre de messages, noeud }
  function noeudReessai() {
    const dernier = fil.messages.length ? fil.messages[fil.messages.length - 1] : null;
    if (!conv || etat.store.mode !== "supabase" || questionWa || !dernier || dernier.role !== "assistant" || reponseEnCours(conv) || !aMoi(conv, moi)) return [];
    if (!reessai || reessai.de !== conv.id || reessai.n !== fil.messages.length) {
      const bouton = h("button", { class: "lien agent-reessayer", type: "button", onclick: () => envoyer({ reprendre: true, reessayer: true }) }, icone("actualiser", 16), tr("Réessayer"));
      reessai = { de: conv.id, n: fil.messages.length, noeud: h("div", { class: "agent-reessai" }, bouton) };
    }
    return [reessai.noeud];
  }
  function avisDuFil() {
    if (vivant || !conv) return (memoire(cleConv()).avis || []).map(noeudAvis);
    const avis = (memoire(conv.id).avis || []).map(noeudAvis);
    if (etatReponse({ enCoursBase: !!reponseEnCours(conv), messages: fil.messages }) !== "interrompue") return [...noeudReessai(), ...avis];
    if (!reprise || reprise.de !== conv.id) {
      // La démonstration ne connaît pas la reprise (store-local.mjs) : la consigne remplace le bouton, jamais un bouton qui échoue.
      const demo = etat.store.mode !== "supabase";
      const bouton = demo ? null : h("button", { class: "secondaire petit", type: "button", onclick: () => envoyer({ reprendre: true }) }, icone("actualiser", 16), tr("Relancer"));
      reprise = { de: conv.id, noeud: h("div", { class: "agent-reprise", role: "status" }, h("p", null, tr("La réponse de l'assistant n'est pas arrivée : votre message est gardé, rien n'est perdu."), demo ? ` ${tr("En démonstration, renvoyez le message.")}` : null), bouton) };
    }
    // La réponse interrompue concerne le dernier message gardé ; une erreur d'envoi, le geste le plus récent : elle vient en dernier, près
    // de la zone de saisie.
    return [reprise.noeud, ...avis];
  }

  // « Pas bien » (migration 74) : dans l'entreprise de la conversation, pour qui peut y noter un apprentissage (agent-retour.mjs).
  const entiteDuFil = () => (conv && conv.entite_id) || etat.entiteId;
  // Les noms masqués d'un « Pas bien » sur une bulle : une réponse à l'équipe peut citer plusieurs clients (planning, vouchers, recherche) et
  // des partenaires. Tous les clients et partenaires chargés, en plus de ceux de la conversation (revue de sécurité).
  const nomsDuFil = () => {
    const m = nomsAMasquer();
    return { noms: [...m.noms, ...[...(etat.db.clients || []), ...(etat.brut.clients || [])].flatMap((x) => [x.prenom, x.nom])].filter(Boolean), entiers: m.entiers };
  };
  function element(it, i) {
    if (it.genre === "personne") {
      // Le premier message d'une conversation ouverte depuis WhatsApp : l'échange du client, à gauche et replié (design n° 4).
      // Le résumé d'une discussion pleine archivée (relecture de la PR 318) : une ligne discrète, puis le reste du message.
      const { resume, reste } = separerResume(it.texte);
      if (resume) {
        const suite = reste ? element({ ...it, texte: reste }, -1) : null;
        return h("div", null, h("p", { class: "agent-etape-wa" }, icone("dossiers", 16), tr("Suite d'une discussion pleine, archivée : client, dossiers et dernier prix accepté repris.")), suite);
      }
      const echange = i === 0 && conv && conv.whatsapp_conversation_id ? echangeWhatsApp(it.texte, { depuisWhatsApp: true }) : echangeWhatsApp(it.texte);
      // « Demander à l'assistant » (PR B) : l'échange replié, puis la question de la personne, à droite comme ses messages.
      if (echange && echange.question) return h("div", { class: "agent-question-wa" }, bulleWhatsApp(echange), h("div", { class: "agent-bulle de-personne" }, paragraphes(echange.question)));
      if (echange) return bulleWhatsApp(echange);
      return h("div", { class: "agent-bulle de-personne" }, paragraphes(it.texte), mentionAuteur(it.auteur));
    }
    // « Pas bien » : la raison et un extrait sans montant (la réponse à l'équipe peut citer des nets, des marges ou des gains), jamais la
    // question tapée (elle peut contenir le message d'un client collé). Relu par l'Assistant seulement, pas par la boîte WhatsApp.
    if (it.genre === "agent") return h("div", { class: "agent-bulle de-agent" }, contenuAgent(it.texte));
    if (it.genre === "pieces") return bullePieces(it.fichiers);
    if (it.genre === "planning") return frise(it.planning);
    // Les vouchers trouvés (trouver_vouchers) : une carte par dossier, avec l'aperçu et le bouton d'envoi.
    if (it.genre === "vouchers") return cartesVouchers(it.vouchers);
    // Un souvenir retenu (migration 186) : « Retenu : … » avec Oublier.
    // Sans `t`, l'élément vient du flux vivant (itemDe) : la ligne est annoncée au lecteur d'écran (R385-12) ; relue de l'historique, non.
    if (it.genre === "souvenir") return ligneSouvenir(it.souvenir, { admin: estAdmin(), t: it.t, annoncer: !it.t });
    return carte(it.carte);
  }
  // Le contenu d'une bulle de l'assistant : le texte, puis « Pas bien ». Aussi posé sur la bulle du flux à la fin de son tour (fermerBulle) :
  // la bulle reçue en flux devient la bulle gardée, sans être recréée.
  // Sous chaque réponse (AS-05, AS-12) : « Copier » et le pouce « Pas bien », deux icônes sur une rangée.
  // Une discussion qui parle d'argent n'est lisible que par qui en a les droits : aucun extrait n'en part dans les apprentissages
  // (relus par d'autres), donc pas de « Pas bien » sur ses réponses.
  const parleArgent = () => !!(vivant && vivant.envoi && (vivant.envoi.evenements || []).some((ev) => ev.t === "etape" && estOutilArgent(ev.outil))) || (fil.messages || []).some((m) => m.role === "assistant" && Array.isArray(m.contenu) && m.contenu.some((b) => b.type === "tool_use" && estOutilArgent(b.name)));
  const gestesReponse = (texte) => (parleArgent() ? h("div", { class: "agent-gestes" }, boutonCopier(texte)) : h("div", { class: "agent-gestes" }, boutonCopier(texte), boutonPasBien({ entiteId: entiteDuFil(), reponse: texte, contexte: "réponse de l'Assistant à l'équipe", masques: nomsDuFil, prix: prixConnus, sansMontants: true })));
  const contenuAgent = (texte) => [...paragraphes(texte), gestesReponse(texte)].filter(Boolean);
  // « écrit par Jérémy » (migration 133) : sous un message tapé par quelqu'un d'autre que la propriétaire de la conversation, discret.
  function mentionAuteur(auteurId) {
    const a = auteurAffiche(auteurId, conv, optsEquipe);
    if (!a) return null;
    return h("small", { class: "agent-auteur" }, a.moi ? tr("écrit par vous") : tr("écrit par {prenom}", { prenom: a.prenom || tr("une personne de l'équipe") }));
  }
  // Les citations de la boîte WhatsApp (#/whatsapp?c=…&m=…) deviennent des liens ; le reste du texte reste du texte.
  // Avec le nom de la conversation citée quand elle est chargée (migration 70).
  const libelleCitation = (m) => {
    const nom = nomWa(m.conversation);
    if (m.message) return nom ? tr("voir le message ({nom})", { nom }) : tr("voir le message");
    return nom ? tr("voir la conversation ({nom})", { nom }) : tr("voir la conversation");
  };
  // Le gras Markdown (« **…** ») devient un <strong> ; le texte reste du texte (morceauxGras, jamais de HTML).
  const avecGras = (t) => morceauxGras(t).map((g) => (g.gras ? h("strong", null, g.texte) : g.texte));
  // Les liens vers les écrans de la comptabilité (agent-liens.mjs, liste blanche) : le mot du lien est celui d'ici, jamais celui du modèle,
  // et l'entreprise est dite quand ce n'est pas celle de l'écran. Toucher le lien passe dans cette entreprise (« ?entite= »).
  const LIBELLES_ECRAN = { banque: N_("Banque, {mois}"), releves: N_("Relevés, {mois}"), fiduciaire: N_("Fiduciaire"), dossier: N_("Ouvrir le dossier"), encaisser: N_("À encaisser"), du: N_("Dû aux partenaires"), analyses: N_("Statistiques") };
  const libelleEcran = (m) => {
    const dossier = m.dossier ? (etat.brut.dossiers || []).find((d) => d.id === m.dossier) : null;
    const nom = dossier && dossier.ref ? tr("Dossier {ref}", { ref: dossier.ref }) : tr(LIBELLES_ECRAN[m.ecran], m.mois ? { mois: `${moisLong(`${m.mois}-01`)} ${m.mois.slice(0, 4)}` } : {});
    const e = entitesAccessibles().find((x) => x.id === m.entite);
    return e && entitesAccessibles().length > 1 ? `${nom} · ${e.nom}` : nom;
  };
  const avecLiens = (t) => morceauxLiens(t, (id) => entitesAccessibles().some((e) => e.id === id)).flatMap((m) => (m.lien ? [h("a", { class: "agent-citation agent-lien-ecran", href: adresseEcran(m.lien) }, libelleEcran(m))] : avecGras(m.texte)));
  const avecCitations = (l) => morceauxCitations(l).flatMap((m) => (m.lien ? [h("a", { class: "agent-citation", href: m.lien }, libelleCitation(m))] : avecLiens(m.texte)));
  const paragraphes = (t) => String(t).split(/\n{2,}/).map((p) => h("p", null, ...p.split("\n").flatMap((l, i) => (i ? [h("br"), ...avecCitations(l)] : avecCitations(l)))));
  function bulleWhatsApp(echange, { nom = nomWaLiee() || (conv ? titreDe(conv) : "") } = {}) {
    const n = echange.messages.length;
    return h(
      "details",
      { class: "agent-bulle agent-whatsapp" },
      h("summary", null, icone("whatsapp", 16), h("span", null, pluriel(n, N_("Échange WhatsApp avec {nom}, {n} message"), N_("Échange WhatsApp avec {nom}, {n} messages"), { nom: nom || tr("le client") }))),
      h("ol", { class: "agent-whatsapp-fil" }, echange.messages.map((m) => h("li", { class: m.deClient ? "client" : "nani" }, h("span", { class: "agent-whatsapp-qui" }, m.deClient ? tr("Client") : tr("Vous"), m.heure ? ` ${m.heure.slice(-5)}` : ""), h("span", null, m.texte))))
    );
  }

  // ---- Envoi ------------------------------------------------------------------------------------------------------------------
  // `reprendre` : « Relancer » une réponse interrompue (la fonction repart du message gardé, sans le réécrire, agent/reprise.js).
  async function envoyer({ whatsapp = null, texte: donne = "", reprendre = false, reessayer = false } = {}) {
    const texte = whatsapp || reprendre ? "" : (donne || champ.value).trim();
    // La première question sur une conversation WhatsApp (PR B) : la fonction joint l'échange elle-même, sans pièce jointe tapée ici.
    // Dans une conversation déjà liée et rouverte depuis WhatsApp (point 4 de la revue de la PR 297) : la fonction joint aussi l'échange frais.
    const question = questionWa && !whatsapp && !reprendre ? questionWa : null;
    const joints = whatsapp || question || reprendre ? [] : pieces.noms();
    if (!texte && !joints.length && !whatsapp && !reprendre) return;
    if (reprendre && !conv) return;
    const cle = cleConv();
    // Une seule réponse à la fois dans une conversation, même depuis un écran refait ou un double appui (agent-envois.mjs) ; une réponse en
    // cours ailleurs (base) aussi : le message reste dans la zone de saisie.
    if (preparation || envoiEnCours(cle) || serveurEnCours()) {
      if (!reprendre && texte) toast(erreurTexte("conversation_occupee"), true);
      return;
    }
    if (question && texte.length > QUESTION_MAX) return void (avertissementLongueur.textContent = tr("Une question sur WhatsApp tient en {max} caractères au plus.", { max: QUESTION_MAX }));
    // Bloqué dès maintenant : un second appui pendant la réduction des images n'envoie pas deux fois.
    preparation = true;
    majEtape();
    // Les fichiers sont préparés (images réduites) avant l'envoi ; une erreur les garde joints et dit quoi faire.
    let fichiers = [];
    if (joints.length) {
      try {
        fichiers = await pieces.prets();
      } catch (err) {
        pieces.erreur.textContent = erreurFichier(err && err.message) || erreurFichier("fichier_illisible");
        preparation = false;
        majEtape();
        return;
      }
    }
    preparation = false;
    if (!donne && !reprendre) champ.value = "";
    // Parti : la base a vidé le brouillon avec la prise de l'envoi (migration 142) ; l'appareil oublie le sien.
    if (!donne && !reprendre) (synchro.envoye(cle), (noteBrouillon.hidden = true));
    else garderBrouillon(cle, champ.value);
    ajuster();
    // Les questions rapides disparaissent dès qu'une question part (et ne reviennent pas par l'historique).
    if (questionWa) {
      questionWa = null;
      delete memoire(cle).questionWa;
      saisieQuestion();
    }
    // Les avis de la réponse précédente (erreur, réponse interrompue) laissent la place à la nouvelle.
    const m = memoire(cle);
    m.avis = [];
    reprise = null;
    // Les fichiers choisis restent en mémoire : si l'envoi échoue, ils reviennent dans la zone de saisie.
    const choisis = pieces.fichiers();
    pieces.vider();
    m.pieces = [];
    // Le même texte renvoyé après un échec garde son identifiant d'envoi : le serveur ne le garde qu'une fois (migration 141).
    const envoiId = reprendre ? null : m.envoiEnAttente && m.envoiEnAttente.texte === texte && !!texte ? m.envoiEnAttente.id : nouvelEnvoi();
    m.envoiEnAttente = null;
    const corps = whatsapp
      ? { entite_id: etat.entiteId, ...(conv ? { conversation_id: conv.id } : {}), whatsapp_conversation_id: whatsapp.whatsapp_conversation_id, whatsapp_mode: whatsapp.whatsapp_mode, whatsapp_pieces: whatsapp.whatsapp_pieces || [], texte: "", envoi_id: envoiId }
      : question
        ? { entite_id: etat.entiteId, ...(conv ? { conversation_id: conv.id } : {}), whatsapp_conversation_id: question.whatsapp_conversation_id, whatsapp_mode: "question", whatsapp_pieces: [], texte, envoi_id: envoiId }
        : reprendre
          ? { entite_id: etat.entiteId, conversation_id: conv.id, texte: "", reprendre: true, ...(reessayer ? { reessayer: true } : {}) }
          : { entite_id: etat.entiteId, conversation_id: conv ? conv.id : null, texte, ...(fichiers.length ? { fichiers } : {}), envoi_id: envoiId };
    // AS-11 : la langue de l'écran, pour que l'agent réponde dans celle de la personne.
    if (langueActive() === "en") corps.langue = "en";
    // R385-05 : cet écran montre « Retenu » avec Oublier ; la fonction ne propose l'outil retenir qu'à un écran qui le déclare.
    // « reglages_outil » : cet écran sait afficher la carte d'un réglage (regler-source.js).
    corps.capacites = [CAPACITE_SOUVENIR, "reglages_outil"];
    // La lecture du flux, hors de l'écran (agent-envois.mjs). Compatibilité avec une fonction agent pas encore redéployée (22.11.2026) : elle
    // ne connaît la discussion liée que pour une question et répond « message_invalide » à un dossier envoyé dedans. La demande repart alors
    // une fois, sans conversation_id (une nouvelle discussion), sans erreur affichée. Rien n'avait été gardé par la fonction.
    const executer = async (surEvenement) => {
      const r = await etat.store.agentEnvoyer(corps, surEvenement).catch(() => ({ erreur: "coupure" }));
      if (r && r.erreur === "message_invalide" && whatsapp && corps.conversation_id) {
        const { conversation_id: _liee, ...sansLiee } = corps;
        return etat.store.agentEnvoyer(sansLiee, surEvenement).catch(() => ({ erreur: "coupure" }));
      }
      return r;
    };
    // Ce qui doit avoir lieu même si personne ne regarde : le texte et les fichiers d'un message qui n'est pas parti reviennent dans le
    // brouillon de la conversation ; le titre devient le nom du client dès qu'une carte le donne ; le bandeau du crédit se relit.
    const titreAvant = conv ? conv.titre : "";
    const apres = async (envoi) => {
      rafraichirBandeauCredit();
      const r = envoi.resultat || {};
      // Déjà reçu (un renvoi, migration 141) : la conversation existe, la réponse y est en cours ou gardée.
      if (r.erreur === "deja_recu" && r.conversation_id && !envoi.conversationId) envoi.conversationId = r.conversation_id;
      const ici = envoi.conversationId || NOUVELLE;
      if (echecReel(r) && !reprendre) {
        if (texte && !lireBrouillon(ici)) garderBrouillon(ici, texte);
        // Le serveur n'a pas gardé le message : le texte revenu dans le brouillon est partagé de nouveau (migration 142).
        if (texte && lireBrouillon(ici) === texte) synchro.taper(ici, texte);
        if (choisis.length && !memoire(ici).pieces.length) memoire(ici).pieces = choisis;
        // Renvoyé tel quel, il garde son identifiant : si la requête était arrivée malgré l'erreur, rien n'est gardé deux fois.
        if (texte) memoire(ici).envoiEnAttente = { texte, id: envoiId };
      }
      if (!envoi.conversationId) return;
      const lu = await etat.store.agentFil(envoi.conversationId).catch(() => null);
      if (!lu) return;
      memoire(envoi.conversationId).fil = lu;
      envoi.filLu = lu;
      const titre = ((conversations || []).find((c) => c.id === envoi.conversationId) || {}).titre || titreAvant;
      const nom = titreAutomatique(titre) ? nomDepuisCartes(lu.cartes) : "";
      if (nom && nom !== titre) await etat.store.agentMajConversation(envoi.conversationId, { titre: nom }).catch(() => null);
    };
    const envoi = lancerEnvoi({ cle, executer, apres });
    // R372-02 : la pastille d'une réponse finie se compte dans son entreprise.
    if (envoi) envoi.entiteId = etat.entiteId;
    if (!envoi) {
      // Une réponse vient de partir dans cette conversation (autre geste, autre écran) : rien n'est parti deux fois.
      if (texte) ((champ.value = texte), garderBrouillon(cle, texte), ajuster());
      if (choisis.length) pieces.ajouter(choisis);
      return void toast(erreurTexte("conversation_occupee"), true);
    }
    envoi.ui = { texte, question, choisis };
    // Ce que la personne vient d'envoyer, tout de suite dans le fil (même clé que la ligne que la base rendra : rien ne bouge à la fin).
    if (!zoneFil.querySelector(".agent-bulle, .agent-frise, .agent-carte")) corpsCourant = [];
    const noeudsAvant = [];
    if (joints.length) noeudsAvant.push(bullePieces(joints));
    if (whatsapp) noeudsAvant.push(h("p", { class: "agent-etape-wa" }, icone("whatsapp", 16), whatsapp.whatsapp_mode === "maj" ? tr("Mise à jour du dossier d'après la conversation WhatsApp") : tr("Dossier d'après la conversation WhatsApp")));
    if (question) noeudsAvant.push(h("p", { class: "agent-etape-wa" }, icone("whatsapp", 16), tr("Avec les derniers messages de la conversation WhatsApp")));
    attacher(envoi, { noeudsAvant });
    if (texte) ajouterItemVivant({ genre: "personne", texte, auteur: moi });
    placerFil();
    // La personne vient d'écrire : son message et la réponse qui arrive, en bas.
    descendre({ forcer: true });
  }

  // La réponse de cet onglet est finie (l'écran la regardait) : erreur dite dans le fil, fil relu en base, liste à jour. Un flux coupé
  // (iPhone en arrière-plan, réseau) n'est pas une erreur : la fonction continue (EdgeRuntime.waitUntil) ; l'écran suit alors la base.
  async function terminer(envoi) {
    if (!vivant || vivant.envoi !== envoi) return;
    fermerBulle();
    const r = envoi.resultat || {};
    const ui = envoi.ui || {};
    const avis = [...vivant.avis];
    if (echecReel(r)) avis.push({ fin: r });
    if (envoi.conversationId || !conv) memoire(envoi.conversationId || NOUVELLE).avis = avis;
    if (echecReel(r)) {
      // Le texte et les fichiers reviennent dans la zone (apres les a gardés dans le brouillon de la conversation).
      if (!champ.value.trim()) ((champ.value = lireBrouillon(cleConv())), ajuster());
      const m = memoire(cleConv());
      if (m.pieces.length && !pieces.fichiers().length) (pieces.ajouter(m.pieces), (m.pieces = []));
      // La question n'est pas partie : elle reste liée à WhatsApp pour le prochain essai (sauf contact personnel ou lecture seule refusée).
      if (ui.question && !["contact_personnel", "whatsapp_introuvable"].includes(r.erreur)) ((questionWa = ui.question), saisieQuestion());
    }
    detacherVivant();
    oublierEnvoi(envoi);
    // Le serveur avait déjà ce message (renvoi) : l'écran passe sur sa conversation et suit sa réponse, rien n'est montré comme une erreur.
    if (r.erreur === "deja_recu" && r.conversation_id && (!conv || conv.id !== r.conversation_id)) {
      conversations = (await etat.store.agentConversations(etat.entiteId).catch(() => null)) || conversations;
      if ((conversations || []).some((c) => c.id === r.conversation_id)) adopterConversation({ t: "conversation", id: r.conversation_id, titre: "" });
    }
    if (conv) {
      // Relecture depuis la base : le fil affiché est exactement celui qui repartira chez l'assistant.
      fil = fusionnerFil(fil, envoi.filLu || (await etat.store.agentFil(conv.id).catch(() => null))) || fil;
      memoire(conv.id).fil = fil;
      conversations = (await etat.store.agentConversations(etat.entiteId).catch(() => null)) || conversations;
      conv = (conversations || []).find((c) => c.id === conv.id) || conv;
      await rafraichirAttente().catch(() => {});
      if (!racine.isConnected) return;
      dessinerListe();
    }
    dessinerFil();
    if (r.erreur === "coupure" || r.erreur === "deja_recu") planifierRelecture();
    // Un changement arrivé d'ailleurs pendant la réponse : relu maintenant.
    if (relectureEnAttente) planifierRelecture();
  }
  // L'erreur qui a arrêté une réponse, dite dans le fil comme une réponse (plafond, crédit), ou en ligne d'erreur avec un geste pour reprendre.
  function noeudErreurFin(r) {
    if (r.erreur === "plafond_du_mois" || r.erreur === "credit_epuise" || r.erreur === "quota_atteint") return h("div", { class: "agent-bulle de-agent agent-arret", role: "alert" }, h("p", null, erreurTexte(r.erreur, r)));
    const texte = r.erreur === "conversation_occupee" && r.par && r.par !== moi && prenomEquipe(equipe, r.par) ? tr("L'assistant répond déjà à {prenom} dans cette conversation. Votre message n'est pas parti : il reste dans la zone de saisie, renvoyez-le dans un instant.", { prenom: prenomEquipe(equipe, r.par) }) : erreurTexte(r.erreur);
    const renvoyable = ["hors_ligne", "occupe", "indisponible", "conversation_occupee", "base", "non_connecte"].includes(r.erreur);
    return h("div", { class: "agent-erreur agent-erreur-geste", role: "alert" }, h("p", null, texte), renvoyable ? h("button", { class: "secondaire petit", type: "button", onclick: () => envoyer() }, tr("Renvoyer")) : null);
  }
  // Une réponse finie pendant qu'on était ailleurs : ses erreurs se disent au retour (le brouillon est déjà revenu, apres).
  function montrerFin(envoi) {
    const r = envoi.resultat || {};
    const avis = envoi.evenements.filter((ev) => ev.t === "erreur").map((ev) => ({ flux: ev }));
    if (echecReel(r)) avis.push({ fin: r });
    if (avis.length) memoire(envoi.conversationId || NOUVELLE).avis = avis;
    if (envoi.filLu && envoi.conversationId === (conv && conv.id)) fil = envoi.filLu;
    oublierEnvoi(envoi);
    // R372-01 : une réponse lue ici, onglet visible, ne laisse pas de pastille (la fonction l'écrit à chaque fin de réponse).
    if (envoi.conversationId && envoi.conversationId === (conv && conv.id)) marquerVue(envoi.conversationId);
  }
  function marquerVue(id) {
    if (!id || !racine.isConnected || document.visibilityState !== "visible") return;
    pastilleVue(id);
    if (typeof etat.store.agentReponseVue === "function") etat.store.agentReponseVue(id).catch(() => {});
  }

  // ---- En direct (migration 133) ---------------------------------------------------------------------------------------------------
  // Une conversation ou une carte a changé (l'autre personne écrit, valide, renomme ; une étape de la réponse est notée) : la liste et le fil
  // ouvert se relisent avec la session, une demi-seconde après le dernier signal. Jamais pendant une réponse de cet écran ni une validation :
  // la relecture attend.
  let minuteurRelecture = null;
  let relectureEnAttente = false;
  const empreinteFil = (f) => JSON.stringify([f.messages.length, f.messages.length ? f.messages[f.messages.length - 1].id : 0, f.cartes.map((c) => `${c.id}:${c.statut}`)]);
  function planifierRelecture(delai = 500) {
    clearTimeout(minuteurRelecture);
    minuteurRelecture = setTimeout(relire, delai);
    // Un signal en direct ou un retour : le brouillon partagé se relit aussi (migration 142), à part du fil.
    clearTimeout(minuteurBrouillon);
    minuteurBrouillon = setTimeout(() => (relireBrouillons(), chargerPastille(etat.store)), delai);
  }
  let minuteurBrouillon = null;
  let relectureEnVol = false;
  async function relire() {
    if (!racine.isConnected) return;
    if (vivant || enValidation.size || relectureEnVol || document.querySelector(".modal-fond, dialog[open]")) {
      relectureEnAttente = true;
      return void (minuteurRelecture = setTimeout(relire, 2000));
    }
    relectureEnAttente = false;
    relectureEnVol = true;
    try {
      const [lues, autre] = await Promise.all([etat.store.agentConversations(etat.entiteId).catch(() => null), unifie ? etat.store.agentConversations(unifie.autre.id).catch(() => null) : null]);
      if (!racine.isConnected || vivant) return;
      if (lues) conversations = lues;
      if (autre) conversationsAutre = autre;
      await rafraichirAttente().catch(() => {});
      // La recherche en cours de frappe n'est pas coupée : seule la liste se refait.
      if (document.activeElement === champRecherche) {
        const liste = colonneListe.querySelector(".agent-conversations, .agent-liste-vide");
        if (liste) liste.replaceWith(listeDessinee());
      } else dessinerListe();
      if (!conv) return;
      const neuve = (conversations || []).find((c) => c.id === conv.id);
      if (!neuve) {
        // Supprimée ailleurs.
        if (lues) {
          conv = null;
          zoneFil.replaceChildren(h("p", { class: "aide" }, erreurTexte("conversation_introuvable")));
        }
        return;
      }
      conv = neuve;
      const id = conv.id;
      // Une réponse finie ailleurs (autre appareil, autre personne) et lue ici : pas de pastille.
      if (dansPastille(id)) marquerVue(id);
      const lu = await etat.store.agentFil(id).catch(() => null);
      if (!lu || !racine.isConnected || vivant || enValidation.size || !conv || conv.id !== id) return;
      const relu = fusionnerFil(fil, lu);
      const change = empreinteFil(relu) !== empreinteFil(fil);
      fil = relu;
      memoire(id).fil = relu;
      if (change) dessinerFil();
      else {
        colonneFil.querySelector(".agent-fil-tete")?.replaceWith(enTete());
        placerFil();
        majEtape();
      }
    } finally {
      relectureEnVol = false;
    }
  }
  // Le canal se ferme dès qu'on quitte l'Assistant (changement d'adresse), pas au signal suivant : reveillerDirect ne le relance plus.
  // Retour sur l'onglet, réseau revenu, page restaurée (iPhone) : le temps réel a pu manquer des signaux pendant l'absence, l'écran relit.
  const auRetour = () => {
    // Onglet caché : le brouillon en attente part tout de suite (l'autre appareil le trouvera). Visible : relu, la plus récente gagne.
    if (document.visibilityState === "hidden") return void synchro.viderTout();
    if (document.visibilityState === "visible" && racine.isConnected) planifierRelecture(150);
  };
  const auDepart = () => synchro.viderTout();
  const auRetourPage = (e) => e.persisted && auRetour();
  if (etat.store.ecouterAgent) {
    const arreterCanal = etat.store.ecouterAgent(() => planifierRelecture());
    const quitter = () => {
      if (racine.isConnected) sauverConversation();
      if (/^#\/agent(\/|$)/.test(location.hash) && racine.isConnected) return;
      arretDirectAgent && arretDirectAgent();
    };
    arretDirectAgent = () => {
      arreterCanal();
      clearTimeout(minuteurRelecture);
      clearTimeout(minuteurServeur);
      detacherVivant();
      window.removeEventListener("hashchange", quitter);
      document.removeEventListener("visibilitychange", auRetour);
      window.removeEventListener("online", auRetour);
      window.removeEventListener("pageshow", auRetourPage);
      window.removeEventListener("pagehide", auDepart);
      clearTimeout(minuteurBrouillon);
      // Les cartes tenues (validation ou « Vérifier avant » en cours) se rendent : personne ne les attend 2 minutes (relecture n° 2).
      for (const id of [...tenues.keys()]) {
        lacher({ id });
        if (!faite(id)) etat.store.agentRendreCarte(id).catch(() => {});
      }
      arretDirectAgent = null;
    };
    window.addEventListener("hashchange", quitter);
    document.addEventListener("visibilitychange", auRetour);
    window.addEventListener("online", auRetour);
    window.addEventListener("pageshow", auRetourPage);
    window.addEventListener("pagehide", auDepart);
  }

  // ---- Frise d'une course -------------------------------------------------------------------------------------------------------
  function frise(plan) {
    const points = lignesFrise(plan);
    const ORIGINE_DUREE = { table: N_("table des temps"), ors: N_("OpenStreetMap"), table_a_verifier: N_("table, ligne à vérifier"), personne: N_("durée donnée par vous"), estimation_web: N_("estimation trouvée sur le web"), simulation: N_("simulée") };
    const sousTrajet = (t) =>
      [
        tr("{d} de route ({source})", { d: texteDuree(t.route_min), source: tr(ORIGINE_DUREE[t.source] || N_("source inconnue")) }),
        t.ferry ? tr("ferry, {m} min d'attente comptées", { m: t.ferry_attente_min }) : "",
        tr("{m} min de marge", { m: t.marge_min }),
      ]
        .filter(Boolean)
        .join(", ");
    const v = plan.vol;
    const verdict = v
      ? h(
          "p",
          { class: `agent-vol ${v.verdict}` },
          icone(v.verdict === "tenable" ? "coche" : "alerte", 18),
          v.verdict === "tenable"
            ? tr("Vol de {h} tenable : arrivée limite {l}, {m} min de marge.", { h: v.heure, l: v.arrivee_limite.heure, m: v.marge_restante_min })
            : v.verdict === "juste"
              ? tr("Vol de {h} juste : arrivée limite {l}, toutes les marges y passent.", { h: v.heure, l: v.arrivee_limite.heure })
              : tr("Vol de {h} pas tenable : arrivée limite {l}.", { h: v.heure, l: v.arrivee_limite.heure })
        )
      : null;
    const date = new Date(`${plan.date}T12:00:00Z`).toLocaleDateString(langueActive() === "en" ? "en-GB" : "fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    return h(
      "figure",
      { class: "agent-frise" },
      h("figcaption", null, tr("Course du {date}", { date }), plan.alertes.includes("temps_simules") ? h("span", { class: "agent-simule" }, tr("Durées de démonstration")) : plan.alertes.includes("estimation_web") ? h("span", { class: "agent-simule" }, tr("Durée trouvée sur le web")) : plan.alertes.includes("temps_a_verifier") ? h("span", { class: "agent-simule" }, tr("Durée à vérifier")) : null),
      h(
        "ol",
        null,
        points.map((p, i) =>
          h(
            "li",
            { class: ["agent-point-course", i === 0 ? "depart" : "", p.rendezVous ? "rdv" : ""].filter(Boolean).join(" ") },
            h("span", { class: "agent-heure" }, p.heure),
            h(
              "div",
              { class: "agent-lieu" },
              h("strong", null, p.lieu),
              i === 0 ? h("span", null, tr("Pickup")) : null,
              p.rendezVous ? h("span", null, p.fourchette ? tr("Rendez-vous, arrivée prévue vers {h}", { h: p.fourchette[0] }) : tr("Rendez-vous")) : p.fourchette ? h("span", null, tr("Arrivée entre {a} et {b}", { a: p.fourchette[0], b: p.fourchette[1] })) : null,
              p.attente ? h("span", null, tr("{m} min sur place, départ à {h}", { m: p.attente, h: p.depart })) : null,
              p.trajet ? h("span", { class: "agent-trajet" }, p.trajet.morceaux ? detailMorceaux(p.trajet.morceaux) : sousTrajet(p.trajet)) : null,
              p.trajet && p.trajet.morceaux ? h("span", { class: "agent-trajet" }, tr("{m} min de marge", { m: p.trajet.marge_min })) : null,
              p.trajet && p.trajet.source_url ? h("a", { class: "agent-trajet", href: p.trajet.source_url, target: "_blank", rel: "noopener noreferrer" }, tr("Source de l'estimation")) : null
            )
          )
        )
      ),
      verdict,
      // Mention exigée par OpenStreetMap et OSRM quand un itinéraire vient d'eux.
      plan.trajets.some((t) => t.source === "ors" || (t.morceaux || []).some((m) => m.source === "ors")) ? h("p", { class: "agent-mention" }, ((m) => (plan.trajets.some((t) => t.moteur === m || (t.morceaux || []).some((x) => x.moteur === m))))("google") ? tr("Itinéraire Google Maps") : plan.trajets.some((t) => t.moteur === "osrm" || (t.morceaux || []).some((m) => m.moteur === "osrm")) ? tr("Itinéraire OSRM, données © contributeurs OpenStreetMap") : tr("Itinéraire openrouteservice, données © contributeurs OpenStreetMap")) : null,
      // Le détail du calcul, replié : les hypothèses et les lieux tels que la carte les a compris (lot 2, design n° 12).
      h("details", { class: "agent-hypotheses" }, h("summary", null, tr("Comment les heures sont calculées")), h("ul", null, plan.hypotheses.map((x) => h("li", null, x)), plan.trajets.filter((t) => t.de_trouve).map((t) => h("li", null, tr("Lieux compris par la carte : {a} vers {b}", { a: t.de_trouve, b: t.vers_trouve }))))) 
    );
  }

  // ---- Cartes ---------------------------------------------------------------------------------------------------------------------
  const devise = () => reglages().devise || "THB";
  const jourCourt = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString(langueActive() === "en" ? "en-GB" : "fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "");
  // Les prix comme partout dans Gestion (formatMontant, design n° 15) : « THB 2'300 ».
  // Un prix égal à un net : le bouton nomme le montant, la personne le confirme en créant.
  const avecConfirmation = (action, donnees, libelle) => {
    const montants = prixAConfirmer(donnees);
    return montants.length && !action.bloque ? { ...action, libelle: tr(libelle, { montant: montants.map((m) => formatMontant(Number(m), devise())).join(", ") }) } : action;
  };
  const prixTexte = (s) => (s.prix === null || s.prix === undefined ? h("span", { class: "agent-prix vide" }, tr("Prix à fixer")) : h("span", { class: "agent-prix" }, formatMontant(Number(s.prix), devise()), h("small", null, s.origine_prix === "saisi" ? tr("donné par vous") : s.origine_prix === "devis" ? tr("devis calculé") : s.origine_prix === "client_non_corrige" ? [tr("prix du client, non corrigé par Nani"), s.prix_catalogue !== undefined && s.prix_catalogue !== null ? ` · ${tr("catalogue : {prix}", { prix: formatMontant(Number(s.prix_catalogue), devise()) })}` : ""].join("") : tr("catalogue"))));
  // L'heure de pickup manque : dit sur la carte, comme « Prix à fixer », avant de créer le dossier (design n° 5).
  // Les sièges enfant ou bébé lus par l'Assistant (22.11.2026), dits sur la carte avant de créer.
  // Par type depuis le 22.11.2026 : « 1 siège enfant, 1 siège bébé », « aucun siège », ou « sièges à choisir » pour un enfant sans choix.
  const siegesTexte = (s, d = {}) => {
    const x = siegesDeCarte(s);
    const liste = [x.enfant ? pluriel(x.enfant, N_("{n} siège enfant"), N_("{n} sièges enfant")) : "", x.bebe ? pluriel(x.bebe, N_("{n} siège bébé"), N_("{n} sièges bébé")) : ""].filter(Boolean).join(", ");
    if (liste) return liste;
    if (x.aucun) return tr("aucun siège");
    return siegesAChoisir({ genre: "reservation", donnees: { ...d, service: s } }) ? h("span", { class: "agent-a-fixer" }, tr("sièges à choisir")) : "";
  };
  const bagagesTexte = (s) => (Number(s.bagages) > 0 ? pluriel(Number(s.bagages), N_("{n} bagage"), N_("{n} bagages")) : "");
  // Les deux remarques d'un service (22.11.2026) : ce que le voucher imprime (vu par le client et le chauffeur) et ce qui reste interne.
  // Les options d'un service sur la carte (26.11.2026) : « + Koh Kradan extension · THB 700 », sous le service, jamais un service à part.
// `qteSaisie(j, o)` : le champ de quantité d'une option par personne (carte proposée), ou null.
const optionsCarte_ = (s, qteSaisie = () => null) => {
  const opts = Array.isArray(s.options) ? s.options : [];
  if (!opts.length) return null;
  const devise = (reglages() || {}).devise || "THB";
  const m = (x) => formatMontant(x, devise);
  // Le prix comme partout : le prix unitaire et son unité (« par personne × 2 »), le total de l'option quand il y en a plusieurs.
  const prixOption = (o) => {
    if (o.prix === null || o.prix === undefined) return h("span", { class: "tag attention" }, tr("prix à saisir"));
    const q = Math.max(1, Number(o.qte) || 1);
    return q > 1 ? `${m(Math.round((o.prix / q) * 100) / 100)} ${libelleUnite(o.unite || "")} × ${q} = ${m(o.prix)}` : `${m(o.prix)} ${o.unite ? libelleUnite(o.unite) : ""}`.trim();
  };
  const complet = s.prix !== null && s.prix !== undefined && opts.every((o) => o.prix !== null && o.prix !== undefined);
  return h(
    "small",
    { class: "agent-options" },
    ...opts.flatMap((o, j) => [j ? h("br") : null, `+ ${o.libelle || ""} · `, prixOption(o), qteSaisie(j, o)]).filter(Boolean),
    h("br"),
    complet ? h("strong", null, tr("Total du service avec ses options : {montant}", { montant: m(Number(s.prix) + opts.reduce((t, o) => t + Number(o.prix), 0)) })) : h("span", { class: "tag attention" }, tr("Total à compléter : un prix manque."))
  );
};
const remarquesCarte = (s) => {
    const voucher = String(s.remarque_voucher || "").trim();
    const interne = [s.note_interne, s.remarque].filter((x) => x && String(x).trim()).join(" ");
    if (!voucher && !interne) return null;
    // AS-13 : seulement ce qui est rempli (plus de « Interne rien » sur chaque service).
    return h("div", { class: "agent-remarques" }, voucher ? h("p", null, h("strong", null, tr("Sur le voucher")), " ", voucher) : null, interne ? h("p", null, h("strong", null, tr("Interne")), " ", interne) : null);
  };
  const pickupTexte = (s) => (s.heure_pickup ? tr("pickup {h}", { h: s.heure_pickup }) : h("span", { class: "agent-a-fixer" }, tr("heure de pickup à fixer")));

  const CLE_FAITE = (id) => `gestion-carte-faite:${id}`;
  const faite = (id) => {
    if (cartesFaites.has(id)) return true;
    try {
      return !!sessionStorage.getItem(CLE_FAITE(id));
    } catch {
      return false;
    }
  };
  const noterFaite = (id) => {
    cartesFaites.add(id);
    try {
      sessionStorage.setItem(CLE_FAITE(id), "1");
    } catch {
      // stockage refusé : la mémoire de l'écran suffit pour cette visite
    }
  };
  // Le devis calculé par Nani sur cette carte (devis-carte.mjs) passe aussi : « Créer le dossier » reprend ses véhicules et son total.
  // Le devis n'est repris que si l'échange n'a pas de nouveau message depuis son calcul (marqueFil).
  const marqueFil = () => {
    const m = fil.messages || [];
    return `${m.length}:${(m[m.length - 1] || {}).cree_le || ""}`;
  };
  // La carte avec ses entreprises corrigées d'un tap (espace unifié), sans les lieux saisis : ce qu'elle dit elle-même.
  const donneesBrutes = (c) => (carteUnifiee(c.donnees) ? avecCorrections(c.donnees, corrections.get(c.id) || {}) : c.donnees);
  const avecQtes = (donnees, edits) => {
    if (!edits || !donnees) return donnees;
    const maj = (sv, i) =>
      sv && Array.isArray(sv.options)
        ? { ...sv, options: sv.options.map((o, j) => { const q = edits[`${i}:${j}`]; if (!q) return o; const q0 = Math.max(1, Number(o.qte) || 1); return { ...o, qte: q, prix: o.prix === null || o.prix === undefined ? o.prix : Math.round((Number(o.prix) / q0) * q * 100) / 100 }; }) }
        : sv;
    return Array.isArray(donnees.services) ? { ...donnees, services: donnees.services.map(maj) } : donnees.service ? { ...donnees, service: maj(donnees.service, 0) } : donnees;
  };
  // Les choix de partenaire, règlement, voucher et sens faits sur la carte (lot D), puis les lieux des retours ajoutés.
  const avecLieux = (c, donnees) => avecLieuxSaisis(donnees, "dossier", lieuxSaisis.get(c.id));
  const donneesCarte = (c) => donneesAvecDevis(c.id, avecLieux(c, donneesDossier(c, avecLieux(c, avecQtes(donneesBrutes(c), qtesSaisies.get(c.id))))), { marque: marqueFil() });
  // Une carte « reservation » avec les lieux remplis sur elle et ses décisions (et son retour, s'il y en a un).
  const donneesReservation = (c) => donneesService(c, avecLieuxSaisis(avecQtes(c.donnees, qtesSaisies.get(c.id)), "reservation", lieuxSaisis.get(c.id)), entiteVisee(c));
  // Le champ de quantité d'une option par personne, sur une carte encore proposée.
  const champQteOption = (c, i) => (j, o) => {
    if (c.statut !== "proposee" || !["pp", "ad"].includes(o.unite)) return null;
    const input = h("input", { type: "number", min: "1", step: "1", inputmode: "numeric", class: "agent-option-qte", value: Math.max(1, Number(o.qte) || 1), "aria-label": tr("Quantité de l'option {nom}", { nom: o.libelle || "" }) });
    input.addEventListener("change", () => {
      const q = Math.max(1, Math.round(Number(input.value) || 1));
      qtesSaisies.set(c.id, { ...(qtesSaisies.get(c.id) || {}), [`${i}:${j}`]: q });
      redessiner(c);
    });
    return h("label", { class: "agent-option-qte-champ" }, " ", tr("Quantité"), " ", input);
  };
  const entrepriseDe = (id) => entitesAccessibles().find((e) => e.id === id) || null;
  const libelleEntreprise = (id) => {
    const e = entrepriseDe(id);
    return e ? LIBELLES_MARQUES[marqueUnifiee(e)] || e.nom : tr("Choisissez Secret ou Taxi");
  };
  // Le badge Secret ou Taxi d'un service, corrigeable d'un tap tant que la carte attend (seulement pour qui travaille dans les deux).
  function badgeEntreprise(c, s, i) {
    const marque = marqueUnifiee(entrepriseDe(s.entite_id)) || "a-choisir";
    const libelle = libelleEntreprise(s.entite_id);
    // Une carte décidée ne garde pas le choix fait d'un tap (la carte enregistrée ne change que de statut) : pas de « à choisir » trompeur.
    if (c.statut !== "proposee" && !s.entite_id) return null;
    // Un service du catalogue garde l'entreprise de son catalogue : badge figé.
    if (!unifie || c.statut !== "proposee" || !badgeModifiable(s)) return h("span", { class: `agent-badge-entreprise ${marque}` }, libelle);
    return h(
      "button",
      {
        type: "button",
        class: `agent-badge-entreprise ${marque}`,
        "aria-label": tr("Entreprise du service : {nom}. Toucher pour changer.", { nom: libelle }),
        onclick: () => {
          const suivante = entrepriseSuivante(s, unifie.entites);
          if (!suivante) return;
          corrections.set(c.id, { ...(corrections.get(c.id) || {}), [i]: { id: suivante.id, slug: marqueUnifiee(suivante) } });
          motifs.delete(c.id);
          redessiner(c);
        },
      },
      libelle
    );
  }
  const estCourse = (c) => c.genre === "dossier" && !!(c.donnees && c.donnees.course);
  // Les lieux d'un transfert qui manquent à la carte (« pickup_a_verifier », « dropoff_a_verifier »), avec les services de l'espace unifié.
  const optionsLieux = () => ({ prestations: etat.brut.prestations || [], taxi: modeTaxi() });
  const lieuxCarte = (c) => (["dossier", "reservation"].includes(c.genre) ? lieuxAVerifier({ ...c, donnees: c.genre === "dossier" ? donneesCarte(c) : donneesReservation(c) }, optionsLieux()) : []);
  // Sous un service dont la carte n'a pas le pickup ou le drop-off : le champ à remplir (relecture de la PR 332), pour toute carte, simple ou
  // mixte. La valeur, sans lien, ne remplit que ce que la carte n'a pas ; la validation se débloque dès que tout est rempli.
  function champsLieux(c, i) {
    if (!["dossier", "reservation"].includes(c.genre)) return null;
    const m = lieuxManquants({ ...c, donnees: c.genre === "dossier" ? donneesDossier(c, donneesBrutes(c)) : donneesService(c, c.donnees, entiteVisee(c)) }, optionsLieux()).find((x) => x.index === i);
    if (!m) return null;
    const saisi = (lieuxSaisis.get(c.id) || {})[i] || {};
    const champ = (cle, libelle, aide) => {
      const cible = `${c.id}:${i}:${cle}`;
      const input = h("input", { type: "text", class: "agent-lieu-champ", value: saisi[cle] || "", autocomplete: "off", "data-lieu": cible, placeholder: aide, "aria-label": libelle });
      input.addEventListener("input", () => {
        const avant = lieuxCarte(c).length;
        const tous = lieuxSaisis.get(c.id) || {};
        lieuxSaisis.set(c.id, { ...tous, [i]: { ...(tous[i] || {}), [cle]: sansLien(input.value) } });
        motifs.delete(c.id);
        // Le bouton se débloque (ou se rebloque) dès que tout est rempli : la carte se redessine et le curseur reste dans le champ.
        if (!avant !== !lieuxCarte(c).length) {
          const fin = input.value.length;
          redessiner(c);
          const neuf = zoneFil.querySelector(`[data-lieu="${cible}"]`);
          if (neuf) (neuf.focus(), neuf.setSelectionRange && neuf.setSelectionRange(fin, fin));
        }
      });
      return h("label", { class: "agent-lieu-saisie" }, h("span", null, libelle), input);
    };
    return h("li", { class: "agent-lieux" }, m.pickup ? champ("lieu_pickup", tr("Pickup"), tr("Hôtel, aéroport, embarcadère")) : null, m.dropoff ? champ("vers", tr("Drop-off"), tr("Hôtel, aéroport, embarcadère")) : null);
  }
  // Les champs de lieu glissés sous chaque service de la liste de la carte.
  const avecChampsLieux = (c, ul) => {
    [...ul.children].forEach((li, i) => {
      const champs = champsLieux(c, i);
      if (champs) li.after(champs);
    });
    return ul;
  };
  // « Envoyé par Jade », puis « Apporteur : pas de fiche chez Taxi » pour une entreprise de la carte sans fiche. Rien n'est bloqué : Nani
  // pourra créer la fiche plus tard. Écran interne seulement, jamais un document du client.
  const blocApporteurCarte = (apporteur, entiteIds) => [
    h("p", { class: "agent-carte-apporteur" }, icone("partenaires", 14), tr("Envoyé par {nom}", { nom: apporteur.nom })),
    ...entreprisesSansFiche(apporteur, entiteIds).map((id) => h("p", { class: "agent-carte-apporteur sans-fiche" }, tr("Apporteur : pas de fiche chez {nom}", { nom: libelleEntreprise(id) }))),
  ];
  // « Tout valider » : les cartes qui s'enregistrent par le code habituel. Une réponse se copie à la main (le presse-papiers n'en garde
  // qu'une) ; un réglage, une demande d'amélioration et une brochure se relisent une à une.
  const VALIDABLES = ["dossier", "reservation", "modification", "temps"];
  // Les cartes du fil, et celles arrivées pendant la réponse en cours (pas encore relues en base).
  const enAttente = () => {
    const vivantes = vivant ? vivant.items.filter((it) => it.genre === "carte").map((it) => it.carte) : [];
    const toutes = [...fil.cartes, ...vivantes.filter((v) => !fil.cartes.some((c) => c.id === v.id))];
    // Une carte à compléter (AS-08) ne se valide pas d'un geste : elle ne compte pas. Une carte avec un avertissement non plus : elle se
    // valide sur elle-même, après l'avoir lu (décision du 10.12.2026). Une carte refaite par une plus récente (PR 519) ne se valide plus.
    return toutes.filter((c) => c.statut === "proposee" && VALIDABLES.includes(c.genre) && !aCompleter(c) && !avertissementsDe(c).length && !dossierRemplace(c, toutes));
  };
  // Les cartes que « Tout valider » laisse à cause de leur avertissement : dites avant de confirmer.
  const averties = () => fil.cartes.filter((c) => c.statut === "proposee" && VALIDABLES.includes(c.genre) && !aCompleter(c) && avertissementsDe(c).length && !dossierDepasse(c));
  // L'encadré d'une carte : les avertissements de la fonction, sans ceux qu'une correction sur la carte a levés, et ceux calculés ici.
  function avertissementsDe(c) {
    const d = c.donnees || {};
    // Espace unifié : « entreprise à choisir » tombe dès que chaque service a son entreprise (corrigée d'un tap).
    const resolu = c.genre === "dossier" && carteUnifiee(d) && (c.statut !== "proposee" || (donneesCarte(c).services || []).every((s) => s.entite_id));
    // Les lieux manquants se recalculent sur la carte (une carte d'avant la relecture de la PR 332 ne les portait pas) : affichés une fois.
    const lieux = lieuxCarte(c);
    const lieuxManquants = lieux.filter((a) => !(c.avertissements || []).includes(a));
    return [...(c.avertissements || []).filter((a) => !(c.statut === "proposee" && pointCorrige(c, a)) && !(resolu && a === "entreprise_a_choisir") && !((a === "pickup_a_verifier" || a === "dropoff_a_verifier") && !lieux.includes(a))), ...lieuxManquants, ...(c.statut === "proposee" && siegesAVerifier(c) ? ["sieges_a_verifier"] : []), ...(c.statut === "proposee" && !dossierDepasse(c) && doublonPossible(c, toutesLesCartes()) ? ["doublon_possible"] : []), ...(c.statut === "proposee" && siegesAChoisir(c) && !(c.avertissements || []).includes("sieges_a_choisir") ? ["sieges_a_choisir"] : [])];
  }
  const aCompleter = (c) => (c.genre === "dossier" && prixAConfirmer(donneesCarte(c)).length > 0) || (c.genre === "reservation" && (prixRefuse(donneesReservation(c).service) || prixAConfirmer(donneesReservation(c)).length > 0)) || (c.genre === "modification" && (!!(c.donnees.option && c.donnees.option.refuse) || prixAConfirmer(c.donnees).length > 0)) || (c.genre === "dossier" && !estCourse(c) && ((donneesCarte(c).services || []).some(prixRefuse) || (!carteUnifiee(c.donnees || {}) && manquesDossier(donneesCarte(c)).length > 0)));
  // « nom du client, prix de Krabi → Lanta »
  const texteManques = (manques, d) =>
    manques
      .map((m) => (m.champ === "nom" ? tr("nom du client") : tr("prix de {service}", { service: ((d.services || [])[m.i] || {}).libelle || ((d.services || [])[m.i] || {}).texte || tr("un service") })))
      .join(", ");

  // Qui a écrit les nombres lus par le devis (migration 133) : la personne connectée ({ moi }), une seule autre personne ({ prenom }), ou
  // « l'équipe » quand plusieurs ont écrit. Un message sans auteur (d'avant) est celui de la propriétaire.
  function auteurDevis(c) {
    const ids = [...new Set(auteursDesTextes(fil.messages, bornesEchange(c, fil.cartes)).map((a) => a || (conv && conv.user_id) || moi))];
    if (!ids.length) return null;
    if (ids.length > 1) return { prenom: tr("l'équipe") };
    return ids[0] === moi ? { moi: true } : { prenom: prenomEquipe(equipe, ids[0]) || tr("l'équipe") };
  }
  // « par Nani » après « Validée » : la carte a été décidée par une autre personne que moi (migration 133, decide_par posé par la base).
  const decidePar = (c) => {
    const p = c.decide_par && c.decide_par !== moi ? prenomEquipe(equipe, c.decide_par) : "";
    return p ? h("span", { class: "agent-carte-par" }, ` ${tr("par {prenom}", { prenom: p })}`) : null;
  };
  const toutesLesCartes = () => [...fil.cartes, ...(vivant ? vivant.items.filter((it) => it.genre === "carte").map((it) => it.carte).filter((v) => !fil.cartes.some((c) => c.id === v.id)) : [])];
  const remplacee = (c) => !!moduleArgent && moduleArgent.remplacee(c, toutesLesCartes());
  // Une carte dossier refaite par une plus récente (même client, mêmes services) : seule la dernière se valide.
  const dossierDepasse = (c) => dossierRemplace(c, toutesLesCartes());
  function carteArgentIci(c) {
    if (moduleArgent) return moduleArgent.carteArgent(c, { valider: () => valider(c), changer: (id) => { redessiner(c); const champ = document.getElementById(id); if (champ) champ.focus({ preventScroll: true }); } });
    import("./agent-argent.mjs").then((m) => { moduleArgent = m; for (const x of toutesLesCartes()) if (x.genre === "argent") redessiner(x); }).catch((err) => console.error("agent : carte d'argent", err));
    return { corps: [h("p", { class: "aide" }, tr("Chargement…"))], action: null };
  }
  const defaireCarte = (c) => moduleArgent.defaireCarte(c, { enValidation, motifCarte, finir: (x) => {
    const maj = toutesLesCartes().find((y) => y.id === x.id);
    if (maj) redessiner(Object.assign(maj, { resultat: x.resultat }));
  } });
  // Ce que le module des groupes reçoit de cet écran.
  const ctxGroupes = () => ({ valider, naviguer, redessiner, toutesLesCartes, enValidation, majOccupe, dansEntreprise, entiteVisee, agir, enregistrerReservation });
  function carteGroupeIci(c) {
    if (groupesEcran) return groupesEcran.carteGroupe(c, ctxGroupes());
    chargerGroupes().then(() => { for (const y of toutesLesCartes()) if (GENRES_GROUPES.includes(y.genre)) redessiner(y); }).catch((err) => console.error("agent : carte", c.genre, err));
    return { corps: [h("p", { class: "aide" }, tr("Chargement…"))], action: null };
  }
  let correctionsEcran = null;
  const chargerCorrections = async () => (correctionsEcran = correctionsEcran || (await import("./agent-corrections.mjs")));
  const ctxCorrections = () => ({ valider, redessiner, agir, motifCarte, dansEntreprise, entiteVisee });
  function carteCorrectionIci(c) {
    if (correctionsEcran) return correctionsEcran.carteCorrection(c, ctxCorrections());
    chargerCorrections().then(() => { for (const y of toutesLesCartes()) if (GENRES_CORRECTION.includes(y.genre)) redessiner(y); }).catch((err) => console.error("agent : carte", c.genre, err));
    return { corps: [h("p", { class: "aide" }, tr("Chargement…"))], action: null };
  }
  function carte(c) {
    const d = c.donnees || {};
    const corps = [];
    let action = null;
    if (GENRES_CORRECTION.includes(c.genre)) {
      const a = carteCorrectionIci(c);
      corps.push(...a.corps);
      action = a.action;
    } else if (GENRES_GROUPES.includes(c.genre)) {
      const a = carteGroupeIci(c);
      corps.push(...a.corps);
      action = a.action;
    } else if (c.genre === "argent") {
      const a = carteArgentIci(c);
      corps.push(...a.corps);
      const depassee = remplacee(c);
      if (depassee) corps.push(h("p", { class: "agent-carte-manque" }, tr("Remplacée par une carte plus récente.")));
      action = a.action && !depassee ? { ...a.action, ...(a.action.ecran ? { puis: { libelle: tr("Ouvrir l'écran"), faire: () => naviguer(a.action.ecran) } } : {}) } : null;
    } else if (estCourse(c)) {
      // Course de taxi : ce que la lecture habituelle des confirmations a compris, avant de créer le dossier et la Booking confirmation.
      const lu = lireConfirmation(d.course.texte || "", { aujourdhui: aujourdhui() }).valeurs || {};
      corps.push(h("p", { class: "agent-carte-client" }, [lu.nom, lu.telephone].filter(Boolean).join(", ")), h("ul", { class: "agent-services" }, h("li", null, h("span", null, h("strong", null, [lu.pickup, lu.dropoff].filter(Boolean).join(" → ") || lu.programme || tr("Course")), h("small", null, [jourCourt(lu.date), lu.heure && tr("pickup {h}", { h: lu.heure }), lu.adultes ? pluriel(Number(lu.adultes) || 0, N_("{n} adulte"), N_("{n} adultes")) : ""].filter(Boolean).join(", "))), lu.prix ? h("span", { class: "agent-prix" }, `${lu.prix} ${devise()}`) : h("span", { class: "agent-prix vide" }, tr("Prix à fixer")))));
      action = { libelle: tr("Créer le dossier et la confirmation de réservation"), faire: () => valider(c), puis: { libelle: tr("Vérifier avant"), faire: () => ouvrirCourse(c) } };
    } else if (c.genre === "dossier") {
      const u = carteUnifiee(d);
      const du = donneesCarte(c);
      corps.push(h("p", { class: "agent-carte-client" }, [d.client && d.client.nom, d.client && d.client.hotel, pluriel(d.adultes || 0, N_("{n} adulte"), N_("{n} adultes")), d.enfants ? pluriel(d.enfants, N_("{n} enfant"), N_("{n} enfants")) : ""].filter(Boolean).join(", ")));
      corps.push(avecChampsLieux(c, h("ul", { class: "agent-services" }, (du.services || []).map((s, i) => h("li", null, h("span", null, h("strong", null, s.libelle || s.texte), h("small", null, ...[jourCourt(s.date), pickupTexte(s), s.vol && tr("vol {v}", { v: s.vol }), siegesTexte(s, d), bagagesTexte(s)].filter(Boolean).flatMap((x, j) => (j ? [", ", x] : [x]))), u ? badgeEntreprise(c, s, i) : null, optionsCarte_(s, champQteOption(c, i)), remarquesCarte(s)), prixTexte(s), blocService(c, i, s, { services: du.services || [], devise: devise(), redessiner: (x) => (motifs.delete(x.id), redessiner(x)) }))))));
      // Espace unifié : deux entreprises, deux dossiers liés ; une seule autre entreprise, le dossier se crée chez elle.
      const ids = [...new Set((du.services || []).map((s) => s.entite_id).filter(Boolean))];
      const mixte = u && ids.length > 1;
      const ailleurs = u && ids.length === 1 && ids[0] !== etat.entiteId;
      // « Vérifier avant » n'existe que pour un dossier simple de l'entreprise active : pas pour une carte mixte, une autre entreprise, ni
      // tant qu'un service n'a pas d'entreprise.
      const aChoisir = u && (du.services || []).some((s) => !s.entite_id);
      action = { libelle: mixte ? tr("Créer les deux dossiers") : ailleurs ? tr("Créer le dossier chez {nom}", { nom: libelleEntreprise(ids[0]) }) : tr("Créer le dossier"), faire: () => valider(c), puis: mixte || ailleurs || aChoisir ? null : { libelle: tr("Vérifier avant"), faire: () => ouvrirDossier(c) } };
      // Un lieu exigé qui manque (relecture de la PR 332) : la validation attend le champ rempli sur la carte (« Vérifier avant » reste là).
      if (lieuxCarte(c).length) action = { ...action, bloque: true };
      // Un retour au point de départ sans programme (lot D) : la fiche le refuserait, le champ est sur la carte.
      if (sansProgramme(du.services).length) action = { ...action, bloque: true, motifBloque: tr(PROGRAMME_A_DIRE) };
      // Nom du client ou prix hors catalogue absent (AS-08) : la fiche les refuserait après coup. « Compléter » l'ouvre sur le champ et dit
      // ce qui manque ; « Vérifier avant » devient inutile (c'est la même fiche).
      const manques = c.statut === "proposee" && !mixte && !ailleurs && !aChoisir ? manquesDossier(du) : [];
      if (manques.length && !lieuxCarte(c).length) {
        corps.push(h("p", { class: "agent-carte-manque" }, tr("À compléter : {liste}.", { liste: texteManques(manques, du) })));
        action = { libelle: tr("Compléter"), faire: () => ouvrirDossier(c, { champ: manques[0] }), puis: null };
      }
      // Un prix refusé (04.12.2026) : sur une carte sans fiche à ouvrir (deux entreprises, autre entreprise), rien ne se crée au tarif du
      // catalogue ; la personne redonne le prix à l'Assistant.
      if (c.statut === "proposee" && (mixte || ailleurs || aChoisir) && (du.services || []).some(prixRefuse)) action = { ...action, bloque: true, motifBloque: tr(PRIX_A_REDONNER) };
      else if (c.statut === "proposee" && (du.services || []).some(prixRefuse)) corps.push(h("p", { class: "aide" }, tr("Pour garder votre prix, redonnez-le à l'Assistant. « Compléter » crée au tarif du catalogue, affiché dans la fiche.")));
      // Seulement quand le bouton crée : « Compléter » ouvre la fiche, son libellé reste.
      if (!manques.length) action = avecConfirmation(action, du, N_("Confirmer {montant} et créer"));
      // Envoyé par un apporteur (PR D) : son nom, et chaque entreprise de la carte où il n'a pas de fiche (le dossier s'y crée sans lui).
      if (d.apporteur && d.apporteur.nom) corps.push(...blocApporteurCarte(d.apporteur, u ? ids : [etat.entiteId]));
      // « Calculer le devis » (devis-carte.mjs) : lancé par Nani, seulement quand trajet, personnes et date sont connus.
      if (c.statut === "proposee") corps.push(blocDevis(du, { id: c.id, textes: () => textesDeNani(fil.messages, bornesEchange(c, fil.cartes)), marque: marqueFil, auteur: () => auteurDevis(c) }));
      // Refaite par une carte plus récente : plus de bouton, la dernière seule se valide.
      if (dossierDepasse(c)) (corps.push(h("p", { class: "agent-carte-manque" }, tr("Remplacée par une carte plus récente."))), (action = null));
    } else if (c.genre === "reservation") {
      const vu = donneesReservation(c);
      const s = vu.service || {};
      const entiteId = entiteVisee(c);
      // Un retour porté par une autre carte « reservation » du même dossier n'est pas proposé une seconde fois.
      const autresCartes = toutesLesCartes().filter((x) => x.id !== c.id && x.genre === "reservation" && x.statut !== "ecartee" && x.donnees && x.donnees.dossier_id === d.dossier_id).map((x) => x.donnees.service);
      const decisions = (x, i) => blocService(c, i, x, { services: [s, vu.retour, ...autresCartes].filter(Boolean), entiteId, devise: devise(), redessiner: (y) => (motifs.delete(y.id), redessiner(y)) });
      const r = vu.retour;
      const ligneRetour = r ? h("li", null, h("span", null, h("strong", null, r.libelle || r.texte), h("small", null, [jourCourt(r.date), r.heure_pickup && tr("pickup {h}", { h: r.heure_pickup })].filter(Boolean).join(", ")), remarquesCarte(r)), prixTexte(r), decisions(r, 1)) : null;
      corps.push(h("p", null, tr("Dossier {ref}", { ref: d.dossier_ref || "" })), avecChampsLieux(c, h("ul", { class: "agent-services" }, h("li", null, h("span", null, h("strong", null, s.libelle || s.texte), h("small", null, ...[jourCourt(s.date), s.heure_pickup && tr("pickup {h}", { h: s.heure_pickup }), s.vol && tr("vol {v}", { v: s.vol }), siegesTexte(s), bagagesTexte(s)].filter(Boolean).flatMap((x, j) => (j ? [", ", x] : [x]))), optionsCarte_(s, champQteOption(c, 0)), remarquesCarte(s)), prixTexte(s), decisions(s, 0)), ligneRetour)));
      // Une option sans prix bloque l'ajout, comme sur la carte « modification » (relecture de la PR 359, N3) : « Vérifier avant » reste là.
      const optionSansPrix = (s.options || []).some((o) => o.prix === null || o.prix === undefined);
      const refuse = prixRefuse(s);
      action = { libelle: tr("Ajouter au dossier"), faire: () => valider(c), puis: { libelle: tr("Vérifier avant"), faire: () => ouvrirReservation(c) }, bloque: lieuxCarte(c).length > 0 || optionSansPrix || refuse, ...(optionSansPrix ? { motifBloque: tr("Le prix d'une option est à saisir : ouvrez « Vérifier avant ».") } : refuse ? { motifBloque: tr("Un prix a été refusé : ouvrez « Vérifier avant ».") } : {}) };
      if (sansProgramme([s]).length) action = { ...action, bloque: true, motifBloque: tr(PROGRAMME_A_DIRE) };
      else if (retourSansPrix(r)) action = { ...action, bloque: true, motifBloque: tr(PRIX_RETOUR_A_DIRE) };
      action = avecConfirmation(action, { service: s }, N_("Confirmer {montant} et ajouter"));
    } else if (c.genre === "modification") {
      corps.push(h("p", null, h("strong", null, d.libelle)), h("p", { class: "agent-modif" }, LIBELLES_MODIF[d.champ] ? h("span", null, tr(LIBELLES_MODIF[d.champ]), " ") : null, h("del", null, d.avant || tr("vide")), " ", icone("fleche", 16), " ", h("ins", null, d.valeur)), d.raison ? h("p", { class: "aide" }, d.raison) : null);
      action = { libelle: tr("Appliquer"), faire: () => valider(c), puis: { libelle: tr("Vérifier avant"), faire: () => ouvrirModification(c) }, ...(d.option && d.option.refuse ? { bloque: true, motifBloque: tr("Un prix a été refusé : ouvrez « Vérifier avant ».") } : {}) };
      action = avecConfirmation(action, d, N_("Confirmer {montant} et appliquer"));
    } else if (c.genre === "temps") {
      corps.push(h("p", { class: "agent-modif" }, h("strong", null, d.de), " ", icone("inverser", 16), " ", h("strong", null, d.vers), " ", h("span", null, texteDuree(d.duree_min))), h("p", { class: "aide" }, [d.ferry ? tr("ferry") : "", d.marge_min ? tr("marge {m} min", { m: d.marge_min }) : "", d.source].filter(Boolean).join(", ")));
      action = { libelle: tr("Ajouter à la table"), faire: () => valider(c) };
    } else if (c.genre === "reglage" && d.sujet === "outil") {
      // Types, genres, champs, vouchers, automatismes, périodes de prix : ce qui change, puis « Appliquer » (avec la prise de la carte).
      if (outilEcran) {
        const p = outilEcran.carteOutil(c, { textesSaisis, valider: () => valider(c) });
        corps.push(...p.corps);
        action = p.action;
      } else {
        corps.push(h("p", { class: "aide", role: "status" }, tr("Préparation de la carte…")));
        chargerOutil().then(() => redessiner(c)).catch((err) => console.error("agent : réglage", err));
      }
    } else if (c.genre === "reglage") {
      const long = String(d.valeur || "").length > 60 || String(d.avant || "").length > 60;
      corps.push(h("p", null, h("strong", null, d.nom)));
      // Le texte d'un message ou d'une voix est un brouillon : elle le retouche sur la carte avant d'appliquer.
      const brouillon = c.statut === "proposee" && ((d.sujet === "message" && d.champ !== "titre") || (d.sujet === "voix" && d.champ !== "lieu"));
      const valeurLongue = () => {
        if (!brouillon) return h("p", { class: "agent-texte-long" }, d.valeur);
        const z = h("textarea", { class: "agent-reponse", rows: 7, maxlength: 4000, "aria-label": tr("Le texte proposé, à relire") });
        z.value = textesSaisis.has(`${c.id}:valeur`) ? textesSaisis.get(`${c.id}:valeur`) : d.valeur || "";
        z.addEventListener("input", () => textesSaisis.set(`${c.id}:valeur`, z.value));
        return z;
      };
      if (long || brouillon) corps.push(d.avant ? h("details", { class: "agent-avant" }, h("summary", null, tr("Texte actuel")), h("p", { class: "agent-texte-long" }, d.avant)) : null, valeurLongue());
      else corps.push(h("p", { class: "agent-modif" }, h("del", null, d.avant || (d.sujet === "voix" && d.champ !== "lieu" ? tr("voix par défaut") : tr("vide"))), " ", icone("fleche", 16), " ", h("ins", null, d.valeur)));
      if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
      const permis = d.sujet === "catalogue" ? peut("catalogue.ecrire") : peut("reglages.ecrire");
      action = permis ? { libelle: tr("Appliquer"), faire: () => appliquerReglage(c) } : null;
      if (!permis) corps.push(h("p", { class: "aide" }, tr("Seule une administratrice peut appliquer ce changement.")));
    } else if (c.genre === "amelioration" && c.statut !== "proposee") {
      // Envoyée ou écartée : le texte tel qu'il est parti (relu et corrigé par la personne), en lecture seule.
      const envoyee = (ameliorations || []).find((a) => a.carte_id === c.id);
      const titreEnvoye = envoyee ? envoyee.titre : d.titre || c.titre;
      corps.push(titreEnvoye !== c.titre ? h("p", null, h("strong", null, titreEnvoye)) : null, h("p", { class: "agent-texte-long" }, envoyee && envoyee.texte ? envoyee.texte : d.texte || ""));
      if (envoyee && (envoyee.pr_url || envoyee.issue_url)) corps.push(h("p", null, h("a", { href: envoyee.pr_url || envoyee.issue_url, target: "_blank", rel: "noopener" }, envoyee.pr_url ? tr("Voir la PR") : tr("Voir la demande"))));
    } else if (c.genre === "amelioration") {
      const titre = h("input", { type: "text", class: "agent-amelioration-titre", maxlength: 80, "aria-label": tr("Titre de la demande") });
      titre.value = textesSaisis.has(`${c.id}:titre`) ? textesSaisis.get(`${c.id}:titre`) : d.titre || c.titre || "";
      titre.addEventListener("input", () => textesSaisis.set(`${c.id}:titre`, titre.value));
      const zone = h("textarea", { class: "agent-reponse", rows: 9, maxlength: 3000, "aria-label": tr("Texte de la demande") });
      zone.value = textesSaisis.has(`${c.id}:texte`) ? textesSaisis.get(`${c.id}:texte`) : d.texte || "";
      zone.addEventListener("input", () => textesSaisis.set(`${c.id}:texte`, zone.value));
      corps.push(titre, zone, h("p", { class: "aide" }, tr("Ce texte sera public sur GitHub, sur le dépôt du site : rien d'un client, d'un prestataire ni aucun montant. L'éditeur du logiciel relit l'amélioration préparée et décide de la mettre en ligne.")));
      if ((c.avertissements || []).some((a) => String(a).startsWith("mot_interne"))) corps.push(h("p", { class: "aide" }, tr("Le texte parle d'argent interne (net, commission) : vérifiez qu'aucun chiffre n'y figure.")));
      action = estAdmin() ? { libelle: tr("Demander cette amélioration"), faire: (bouton) => demanderAmelioration(c, titre.value, zone.value, bouton) } : null;
      if (!estAdmin()) corps.push(h("p", { class: "aide" }, tr("Seule une administratrice peut demander une amélioration.")));
    } else if (c.genre === "reponse") {
      // Conversation liée à un apporteur (revue PR 298) : la carte dit à qui va la réponse.
      const versApporteur = d.destinataire === "apporteur";
      if (d.destinataire) corps.push(h("p", { class: `agent-destinataire ${versApporteur ? "apporteur" : "client"}` }, versApporteur ? tr("Réponse à {nom} (apporteur)", { nom: d.apporteur_nom || tr("l'apporteur") }) : tr("Réponse au client")));
      const zone = h("textarea", { class: "agent-reponse", rows: 8, "aria-label": versApporteur ? tr("Réponse à l'apporteur") : tr("Réponse au client"), lang: d.langue === "en" ? "en" : "fr" });
      // La retouche de Nani survit à un redessin, un retour sur la conversation ou un autre écran (textesSaisis).
      zone.value = textesSaisis.has(c.id) ? textesSaisis.get(c.id) : d.message || "";
      zone.addEventListener("input", () => textesSaisis.set(c.id, zone.value));
      // Un montant interne ou un nom de partenaire signalé bloque la copie tant qu'il reste dans le texte (agent-calc.mjs, resteBloque).
      const bloquants = bloquantsReponse(c.avertissements);
      const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true });
      corps.push(zone, alerte);
      // « Pas bien » sur la réponse au client préparée (la carte reste à copier ou à écarter).
      const pasBien = boutonPasBien({ entiteId: entiteDuFil(), reponse: d.message || "", contexte: d.langue === "en" ? "réponse au client en anglais préparée par l'Assistant" : "réponse au client préparée par l'Assistant", masques: () => nomsAMasquer(c), prix: prixConnus, carteId: c.id });
      if (pasBien) corps.push(pasBien);
      action = {
        libelle: tr("Copier la réponse"),
        faire: () => (resteBloque(zone.value, bloquants).length ? null : copier(c, zone.value)),
        lier: (bouton) => {
          const maj = () => {
            const reste = resteBloque(zone.value, bloquants);
            bouton.disabled = reste.length > 0;
            alerte.hidden = !reste.length;
            alerte.textContent = !reste.length ? "" : reste.includes(CONTROLE_IMPOSSIBLE) ? tr("Les nets n'ont pas pu être relus pour contrôler la réponse : elle ne se copie pas. Préparez-la de nouveau.") : tr("À retirer avant de copier : {liste}. Ces chiffres et ces noms ne vont jamais au client.", { liste: reste.map((x) => (x === MONTANT_MASQUE ? tr("un montant égal à un net interne") : x)).join(", ") });
          };
          zone.addEventListener("input", maj);
          maj();
        },
      };
    } else if (c.genre === "procedure") {
      // Procédure métier (migration 310) : relue et retouchée ici, enregistrée par une administratrice seulement.
      const p = carteProcedure(c, { textesSaisis, valider: () => valider(c) });
      corps.push(...p.corps);
      action = p.action;
    } else if (c.genre === "brochure") {
      const b = carteBrochure(c, { valider: () => decider(c, "validee") });
      corps.push(...b.corps);
      action = b.action;
    }
    const avertissements = avertissementsDe(c);
    const avert = avertissements.length && c.genre !== "amelioration" && d.sujet !== "outil" ? h("ul", { class: "assistant-avertissements" }, avertissements.map((a) => h("li", null, texteAvertissement(a)))) : null;
    const libelles = { dossier: estCourse(c) ? N_("Course") : N_("Nouveau dossier"), reservation: N_("Service à ajouter"), modification: N_("Modification"), reponse: c.genre === "reponse" && d.destinataire === "apporteur" ? N_("Réponse à l'apporteur") : N_("Réponse au client"), temps: N_("Temps de trajet"), reglage: N_("Réglage"), amelioration: N_("Amélioration de l'outil"), brochure: N_("Brochure à importer"), argent: c.genre === "argent" && moduleArgent ? moduleArgent.genreArgent(c) : N_("Argent"), annulation: N_("Annulation"), meteo: N_("Avis de météo"), rappels: N_("Rappels de demain"), correction: N_("Correction"), rattachement: N_("Rattachement"), fusion_clients: N_("Fusion de deux fiches"), procedure: N_("Procédure") };
    // Une demande envoyée montre son suivi (envoyée, PR prête, en ligne, refusée).
    const suivi = c.genre === "amelioration" && c.statut === "validee" ? (ameliorations || []).find((a) => a.carte_id === c.id) : null;
    const decidee = c.statut !== "proposee";
    const motif = motifs.get(c.id);
    // Une carte d'argent dit déjà son geste au-dessus : son titre est la personne.
    // Une carte de réglage de l'outil dit son sujet en première ligne : pas de second titre.
    const titreCarte = c.genre === "argent" ? d.partenaire || d.client || "" : GENRES_GROUPES.includes(c.genre) || d.sujet === "outil" ? "" : c.titre;
    return h(
      "article",
      { class: `agent-carte ${c.statut}`, "data-carte": c.id },
      h("header", null, h("span", { class: "agent-carte-genre" }, tr(libelles[c.genre] || N_("Proposition"))), titreCarte && titreCarte !== tr(libelles[c.genre] || "") ? h("h3", null, titreCarte) : null),
      ...corps,
      avert,
      decidee
        ? h("div", { class: "agent-carte-fin" }, h("p", { class: "agent-carte-sort" }, icone(c.statut === "validee" ? "coche" : "fermer", 16), suivi ? tr(STATUTS_AMELIORATION[suivi.statut] || N_("Envoyée, en préparation")) : c.statut === "validee" ? (c.genre === "amelioration" ? tr("Envoyée") : c.genre === "reglage" ? (outilEcran && outilEcran.etatDeLaCarte(c) === "annulee" ? tr("Annulé") : tr("Appliqué")) : c.genre === "argent" ? (c.resultat && c.resultat.defait_le ? tr("Annulée") : tr("Enregistrée")) : c.genre === "annulation" ? (c.resultat && c.resultat.defait_le ? tr("Défaite") : tr("Enregistrée")) : c.genre === "meteo" ? tr("Fait") : c.genre === "rappels" ? tr("Ouvert") : c.genre === "procedure" ? tr("Enregistrée") : GENRES_CORRECTION.includes(c.genre) ? (c.resultat && c.resultat.defait_le ? tr("Annulée") : tr("Corrigé")) : tr("Validée")) : tr("Écartée"), decidePar(c)), c.statut === "validee" ? suite(c) : null)
        : h(
            "div",
            { class: "actions gauche" },
            motif ? h("p", { class: "erreur-form pleine-largeur", role: "alert" }, motif.motif) : null,
            motif && motif.entreprise ? h("button", { class: "principal", type: "button", onclick: () => passerA(motif.entreprise, d.course ? d.course.texte : "") }, tr("Passer à {nom}", { nom: motif.entreprise.nom })) : null,
            action && action.bloque ? h("p", { class: "aide pleine-largeur" }, action.motifBloque || tr("Remplissez le pickup ou le drop-off ci-dessus pour valider.")) : null,
            action ? lierBouton(h("button", { class: motif && motif.entreprise ? "secondaire" : "principal", type: "button", disabled: !!action.bloque || enValidation.has(c.id), "aria-busy": enValidation.has(c.id) ? "true" : null, onclick: (e) => agir(e.currentTarget, action) }, enValidation.has(c.id) ? (["argent", "annulation", "reglage", ...GENRES_CORRECTION].includes(c.genre) ? tr("Enregistrement…") : GENRES_GROUPES.includes(c.genre) ? tr("Un instant…") : tr("Création…")) : action.libelle), action) : null,
            action && action.puis ? h("button", { class: "secondaire", type: "button", disabled: enValidation.has(c.id), onclick: () => !enValidation.has(c.id) && action.puis.faire() }, action.puis.libelle) : null,
            h("button", { class: "secondaire", type: "button", disabled: enValidation.has(c.id), onclick: () => !enValidation.has(c.id) && ecarter(c) }, tr("Écarter"))
          )
    );
  }

  // Le bouton principal d'une carte : désactivé dès le geste et jusqu'à la fin (un double tap ne lance qu'une action).
  async function agir(bouton, action) {
    if (bouton.disabled || bouton.getAttribute("aria-busy") === "true") return;
    bouton.disabled = true;
    bouton.setAttribute("aria-busy", "true");
    try {
      await action.faire(bouton);
    } finally {
      if (bouton.isConnected) {
        bouton.disabled = !!action.bloque;
        bouton.removeAttribute("aria-busy");
      }
    }
  }

  function lierBouton(bouton, action) {
    if (action.lier) action.lier(bouton);
    return bouton;
  }

  // Après une validation : le dossier, son voucher (ou la Booking confirmation chez Taxi) et le message WhatsApp, d'un geste. Après un
  // rechargement ou un retour, la suite se retrouve par les dossiers réellement créés (dossier relié, dossier lié), pas par la mémoire de
  // la visite (design n° 5). Un bouton principal par document, « Ouvrir le dossier » en lien.
  function suite(c) {
    const base = suiteHabituelle(c);
    if (!["modification", "dossier"].includes(c.genre) || !c.resultat) return base;
    if (!groupesEcran) {
      chargerGroupes().then(() => redessiner(c)).catch((err) => console.error("agent : défaire", err));
      return base;
    }
    return groupesEcran.suiteDefaire(c, base, ctxGroupes());
  }
  // Ce qu'il faut pour défaire est gardé dès que la carte est validée (migration 271) ; le retour en arrière lui-même se charge à la demande.
  const noterDefaire = async (c, r) => (["modification", "dossier"].includes(c.genre) ? (await chargerGroupes()).noterDefaire(c, r, ctxGroupes()) : undefined);
  function suiteHabituelle(c) {
    if (c.genre === "reglage") {
      if (outilEcran) return outilEcran.suiteOutil(c, { redessiner });
      chargerOutil().then(() => redessiner(c)).catch((err) => console.error("agent : réglage", err));
      return null;
    }
    if (c.genre === "procedure") return estAdmin() ? h("p", { class: "agent-suite-liens" }, h("a", { href: "#/procedures" }, tr("Voir les procédures"))) : null;
    if (c.genre === "argent") return moduleArgent ? moduleArgent.suiteArgent(c, { defaire: (bouton) => agir(bouton, { faire: () => defaireCarte(c) }) }) : null;
    if (GENRES_CORRECTION.includes(c.genre)) return correctionsEcran ? correctionsEcran.suiteCorrection(c, ctxCorrections()) : null;
    if (GENRES_GROUPES.includes(c.genre)) return groupesEcran ? groupesEcran.suiteGroupe(c, ctxGroupes()) : null;
    const r = resultats.get(c.id) || dossiersDeLaCarte(c, { conv, dossiers: etat.brut.dossiers || [], cartes: fil.cartes });
    if (!r || !r.dossier) return null;
    const dossier = r.dossier;
    // Deux dossiers liés (Secret et Taxi) ou un dossier créé dans l'autre entreprise : le voucher de Secret d'abord, puis la Booking
    // confirmation de Taxi, chacun dans son entreprise.
    const autres = (r.dossiers || [dossier]).filter(Boolean);
    if (autres.length > 1 || dossier.entite_id !== etat.entiteId) {
      const entites = entitesAccessibles();
      return h(
        "div",
        { class: "actions gauche agent-suite" },
        ordreEnvois(autres, entites).map((d, i) => {
          const taxi = marqueUnifiee(entites.find((e) => e.id === d.entite_id)) === "taxi";
          return h("button", { class: "principal", type: "button", onclick: () => voucherDans(d) }, icone("whatsapp", 18), taxi ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher Secret"));
        }),
        h("p", { class: "agent-suite-liens" }, ordreEnvois(autres, entites).map((d) => h("a", { href: `#/dossier/${d.id}?entite=${d.entite_id}` }, tr("Ouvrir le dossier {ref}", { ref: d.ref || "" }))))
      );
    }
    if (r.course) return h("div", { class: "agent-suite" }, blocBooking(r.course), h("p", { class: "agent-suite-liens" }, h("a", { href: `#/dossier/${dossier.id}` }, tr("Ouvrir le dossier {ref}", { ref: dossier.ref || "" }))));
    return h(
      "div",
      { class: "actions gauche agent-suite" },
      h("button", { class: "principal", type: "button", onclick: () => voucher(dossier.id) }, icone("whatsapp", 18), modeTaxi() ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher")),
      h("p", { class: "agent-suite-liens" }, h("a", { href: `#/dossier/${dossier.id}` }, tr("Ouvrir le dossier {ref}", { ref: dossier.ref || "" })))
    );
  }
  let blocBooking = () => null;
  // Le voucher d'un dossier d'une autre entreprise : l'écran d'envoi habituel, dans son entreprise (logo, textes, Booking confirmation),
  // puis retour à l'entreprise de la conversation quand la fenêtre se ferme.
  // Le retour est synchrone, dans le rappel de fermeture de la fenêtre, avant toute navigation (ouvrirDansEntreprise).
  const changerSansNaviguer = (id) => etat.entiteId !== id && changerEntite(id, { naviguer: false });
  const chargerVoucher = () => Promise.all([import("./creation-course.mjs"), import("./voucher-envoi.mjs")]);
  function ouvrirVoucher([{ courseDuDossier }, { envoyerVoucher }], dossierId, revenir) {
    const x = courseDuDossier(dossierId);
    if (!x.reservation) return void toast(tr("Ce dossier n'a pas encore de service à mettre sur un voucher."), true), false;
    if (revenir) envoyerVoucher(x, { avantNavigation: revenir });
    else envoyerVoucher(x);
    return true;
  }
  const voucherDans = (d) => ouvrirDansEntreprise({ id: d.entite_id, origine: etat.entiteId, changer: changerSansNaviguer, charger: chargerVoucher, ouvrir: (m, revenir) => ouvrirVoucher(m, d.id, revenir) });
  const voucher = async (dossierId) => ouvrirVoucher(await chargerVoucher(), dossierId, null);

  // Une carte refaite seule (motif, validation, suite) : son nœud prend la place de l'ancien, sous la même clé (le fil n'est pas refait).
  function redessiner(c) {
    const cle = `carte:${c.id}`;
    const ancien = noeuds.get(cle) || zoneFil.querySelector(`[data-carte="${c.id}"]`);
    const n = carte(c);
    n.dataset.message = cle;
    n._sig = signature({ genre: "carte", carte: c }, -1);
    noeuds.set(cle, n);
    corpsCourant = corpsCourant.map((x) => (x === ancien ? n : x));
    if (vivant) vivant.noeuds = vivant.noeuds.map((x) => (x === ancien ? n : x));
    // `parentNode` et non `isConnected` : une carte peut se refaire avant que l'écran soit posé dans la page (code de la carte arrivé entre-temps).
    if (ancien && ancien.parentNode) ancien.replaceWith(n);
    majToutValider();
  }
  // ---- Prise d'une carte en équipe (migration 133, relecture de la PR 366) -------------------------------------------------------
  // Le prénom de qui tient ou a décidé une carte : « vous » pour moi, le prénom connu, sinon « une personne de l'équipe ».
  const quiEst = (id) => (!id ? tr("une personne de l'équipe") : id === moi ? tr("vous") : prenomEquipe(equipe, id) || tr("une personne de l'équipe"));
  // Le motif d'un refus de la base, dit avec le prénom.
  // `ecart` : le refus d'un « Écarter » (rien n'est écarté).
  function motifCarte(r, { ecart = false } = {}) {
    if (!r) return tr("Rien n'a été enregistré.");
    if (ecart && r.raison === "decidee") return r.statut === "ecartee" ? tr("Cette carte a déjà été écartée par {qui}.", { qui: quiEst(r.par) }) : tr("Cette carte a déjà été validée par {qui} : elle ne s'écarte plus, le dossier existe.", { qui: quiEst(r.par) });
    if (ecart && r.raison === "prise") return tr("{qui} valide cette carte en ce moment : elle ne s'écarte pas.", { qui: quiEst(r.par) });
    if (r.raison === "envoyee") return tr("Cette demande est déjà partie sur GitHub : elle ne s'écarte plus.");
    if (r.raison === "decidee") return r.statut === "ecartee" ? tr("Cette carte a déjà été écartée par {qui} : rien n'est créé.", { qui: quiEst(r.par) }) : tr("Cette carte a déjà été validée par {qui} : rien n'est créé une seconde fois.", { qui: quiEst(r.par) });
    if (r.raison === "prise" && r.par === moi) return tr("Cette carte est déjà en cours de validation dans un autre onglet : rien n'est créé deux fois.");
    if (r.raison === "prise") return tr("{qui} valide cette carte en ce moment : rien n'est créé deux fois.", { qui: quiEst(r.par) });
    if (r.raison === "reprise") return tr("{qui} a repris cette carte pendant que vous la vérifiiez : rien n'a été enregistré de votre côté.", { qui: quiEst(r.par) });
    if (r.raison === "libre") return tr("Cette carte n'est plus prise par vous : rien n'a été enregistré. Rouvrez-la pour la valider.");
    if (r.raison === "introuvable") return tr("Cette proposition n'existe plus.");
    return tr("Rien n'a été enregistré.");
  }
  // Prendre la carte avant tout enregistrement. Une prise d'une autre personne sans nouvelle depuis plus de 2 minutes se reprend seulement en
  // le sachant (confirmation) ; son enregistrement à elle sera ensuite refusé (controler_agent_carte). Rend true, ou le motif du refus.
  async function prendreCarte(c) {
    let r = etat.store.agentPrendreCarteEquipe ? await etat.store.agentPrendreCarteEquipe(c.id) : { ok: await etat.store.agentPrendreCarte(c.id), raison: "prise" };
    if (r && r.ok) return true;
    if (r && r.raison === "expiree") {
      const qui = quiEst(r.par);
      const minutes = Math.max(2, Math.round((Date.now() - Date.parse(r.depuis || "")) / 60000) || 2);
      if (!(await confirmer(tr("{qui} a commencé à valider cette carte il y a {n} min sans terminer. La reprendre ? Si {qui} enregistre ensuite de son côté, ce sera refusé : rien ne sera créé deux fois.", { qui, n: minutes }), tr("Reprendre la carte")))) return tr("Carte laissée à {qui} : rien n'a été enregistré.", { qui });
      r = await etat.store.agentPrendreCarteEquipe(c.id, { forcer: true });
      if (r && r.ok) return true;
    }
    if (r && r.raison === "decidee") planifierRelecture();
    return motifCarte(r);
  }
  // Tant qu'on travaille sur une carte (validation, fenêtre « Vérifier avant »), la prise se renouvelle toutes les 45 s : elle n'expire pas
  // pour les autres. Perdue (reprise ailleurs), la carte le dit tout de suite.
  const tenues = new Map();
  function tenir(c) {
    lacher(c);
    if (!etat.store.agentControlerCarte) return;
    tenues.set(
      c.id,
      setInterval(async () => {
        const r = await etat.store.agentControlerCarte(c.id).catch(() => null);
        if (r && !r.ok && r.raison !== "erreur") {
          lacher(c);
          motifs.set(c.id, { motif: motifCarte(r), entreprise: null });
          toast(motifCarte(r), true);
          planifierRelecture();
        }
      }, 45_000)
    );
  }
  function lacher(c) {
    clearInterval(tenues.get(c.id));
    tenues.delete(c.id);
  }
  // Juste avant d'écrire : la carte est-elle toujours proposée et prise par moi ? Rend null pour écrire, sinon le motif (rien n'est écrit).
  async function controleAvantEcriture(c) {
    if (!etat.store.agentControlerCarte) return null;
    const r = await etat.store.agentControlerCarte(c.id).catch(() => ({ ok: false, raison: "erreur" }));
    if (r && r.ok) return null;
    lacher(c);
    planifierRelecture();
    return r && r.raison === "erreur" ? tr("La carte n'a pas pu être vérifiée : rien n'a été enregistré, réessayez.") : motifCarte(r);
  }
  // « Écarter » passe par la base : jamais une carte validée (le dossier existe) ni une carte qu'une autre personne valide en ce moment.
  async function ecarter(c) {
    try {
      const r = etat.store.agentEcarterCarte ? await etat.store.agentEcarterCarte(c.id) : { ok: true, carte: await etat.store.agentCarte(c.id, "ecartee") };
      if (!r || !r.ok) {
        const motif = motifCarte(r, { ecart: true });
        motifs.set(c.id, { motif, entreprise: null });
        redessiner(c);
        toast(motif, true);
      }
    } catch (err) {
      toast(err.message, true);
    }
    // Le fil relu : la carte montre son vrai statut (écartée, ou validée ailleurs).
    fil = (await etat.store.agentFil(conv.id).catch(() => null)) || fil;
    await rafraichirAttente();
    dessinerListe();
    dessinerFil();
  }

  async function decider(c, statut) {
    const maj = await etat.store.agentCarte(c.id, statut);
    fil.cartes = fil.cartes.map((x) => (x.id === maj.id ? maj : x));
    // Une carte arrivée pendant la réponse en cours n'est pas encore dans le fil relu : son élément vivant suit.
    if (vivant) vivant.items = vivant.items.map((it) => (it.genre === "carte" && it.carte.id === maj.id ? { ...it, carte: maj } : it));
    await rafraichirAttente();
    dessinerListe();
    redessiner(maj);
    return maj;
  }

  // Après chaque carte enregistrée (migration 54) : la conversation se relie au dossier qu'elle a créé ou touché (si elle n'en a pas déjà
  // un), et ce que la personne a changé par rapport à la proposition est gardé pour l'entreprise. `enregistre` : ce qui a vraiment été
  // enregistré ({ reservations } pour un dossier, { reservation } pour un service, { message } pour une réponse) ; pour un dossier sans
  // `enregistre`, ses réservations sont relues. Une panne ici ne gêne jamais la validation.
  // `entiteId` : l'entreprise du dossier (espace unifié), où ses apprentissages sont gardés.
  // `typeLie` : le type du contact WhatsApp lié, relu (noterReussite) ; un apporteur ne relie pas la conversation au dossier (revue PR 298).
  // Les noms à masquer dans un apprentissage (correction ou « Pas bien ») : le client du dossier `idNoms` (celui de la carte, ou celui déjà
  // relié à la conversation), les noms donnés dans les cartes « dossier » de la conversation (une réponse copiée avant que la conversation
  // ait un dossier ne garde pas le nom du client), et les noms d'apporteur (revue PR 298) : fiche reliée à la conversation WhatsApp, toutes
  // les fiches « apporteur », noms des cartes. Aussi le nom de la conversation WhatsApp liée (le contact).
  function nomsAMasquer(c = null, idNoms = conv && conv.dossier_id) {
    const dossier = idNoms ? etat.db.dossiers.find((d) => d.id === idNoms) : null;
    const client = dossier ? etat.db.clients.find((x) => x.id === dossier.client_id) : null;
    const waLue = conv && conv.whatsapp_conversation_id ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === conv.whatsapp_conversation_id) || null : null;
    const cartes = c ? [c, ...fil.cartes] : fil.cartes;
    // Un contact typé (partenaire, apporteur) ou relié à une fiche partenaire : son nom se masque en entier.
    const typee = (x) => !!x && (["partenaire", "apporteur"].includes(x.type_contact) || !!x.partenaire_id);
    return {
      // Les noms du client, masqués mot par mot (sauf mots courants et mots de deux lettres).
      noms: [client && client.prenom, client && client.nom, waLue && !typee(waLue) ? waLue.nom : "", ...fil.cartes.filter((x) => x.genre === "dossier").map((x) => ((x.donnees || {}).client || {}).nom)].filter(Boolean),
      // Les partenaires, les apporteurs et les contacts typés, masqués en entier (revue de la PR 312).
      entiers: [
        // Les apporteurs et les contacts typés sont souvent des personnes (« Somchai (driver) ») : aussi mot par mot, hors mots courants.
        ...nomsApporteurAMasquer({ partenaires: etat.brut.partenaires || [], conversationWa: waLue, cartes }).map((nom) => ({ nom, personne: true })),
        ...(etat.brut.partenaires || []).map((x) => x.nom),
        // Migration 110 : plus de type « hôtel », un contact typé est une personne.
        ...(etat.brut.whatsapp_conversations || []).filter(typee).map((x) => ({ nom: x.nom, personne: true })),
      ].filter((x) => x && (typeof x === "string" || x.nom)),
    };
  }
  // Les prix connus au moment d'un « Pas bien » (demande de Jérémy, 22.11.2026), dans l'entreprise de la conversation :
  //   - ventes : catalogue (prix de vente des prestations et des trajets), prix des cartes de la conversation (dont ceux que la règle des
  //     PR 306 et 307 a déjà repris de la conversation : « donné par vous », « prix du client non corrigé »), réservations du dossier relié,
  //     et les montants tapés par la personne dans cette conversation (règle de la PR 306, même lecture montantsDuTexte, jamais un échange
  //     WhatsApp joint ni une phrase qui parle de net) ;
  //   - nets : catalogue et dossier relié, seulement avec le droit de voir les nets (« partenaires.nets ») ; sinon null, et un montant qui
  //     serait un net devient une question.
  function prixConnus() {
    const ent = entiteDuFil();
    const ventes = new Set();
    const ajouter = (set, v) => {
      const n = Number(v);
      if (n > 0) set.add(n);
    };
    // Les prix des périodes et des paliers sont aussi des prix de vente ; leurs nets ne partent pas non plus (prix-calc.mjs).
    for (const p of etat.brut.prestations || []) if (p.entite_id === ent) for (const v of tousLesPrix(p)) ajouter(ventes, v);
    for (const t of etat.brut.trajets || []) if (t.entite_id === ent) for (const k of ["prix_adulte", "prix_enfant"]) ajouter(ventes, t[k]);
    for (const c of fil.cartes) {
      const d = c.donnees || {};
      for (const sv of [...(d.services || []), d.service].filter(Boolean)) ajouter(ventes, sv.prix);
    }
    const dossierId = conv && conv.dossier_id;
    for (const r of etat.brut.reservations || []) if (dossierId && r.dossier_id === dossierId) ajouter(ventes, r.montant_vente);
    filDepuis(fil.messages, []).forEach((it, i) => {
      if (it.genre !== "personne" || echangeWhatsApp(it.texte, { depuisWhatsApp: i === 0 && !!(conv && conv.whatsapp_conversation_id) }) || /<\/?(?:conversation|question)>/.test(it.texte)) return;
      // Le résumé d'une discussion pleine remplacée : du contexte, jamais un prix accepté.
      for (const phrase of String(separerResume(it.texte).reste).split(/\n+|(?<=[.!?;])\s+/)) if (!phraseInterne(phrase)) for (const n of montantsDuTexte(phrase)) ajouter(ventes, n);
    });
    if (!(permissionsDe(ent) || []).includes("partenaires.nets")) return { ventes, nets: null };
    const nets = new Set(dossierId ? netsDuDossier(dossierId) : []);
    const services = new Set([...(etat.brut.prestations || []), ...(etat.brut.trajets || [])].filter((x) => x.entite_id === ent).map((x) => x.id));
    for (const n of etat.brut.prestations_nets || []) if (services.has(n.prestation_id)) for (const x of tousLesNets(n)) ajouter(nets, x.montant);
    for (const n of etat.brut.trajets_nets || []) if (services.has(n.trajet_id)) for (const k of ["net_adulte", "net_enfant"]) ajouter(nets, n[k]);
    return { ventes, nets };
  }
  // Les nets, marges et commissions du dossier (lus seulement par qui a le droit de les voir) : une remarque qui en cite un n'est pas apprise.
  function netsDuDossier(idNoms) {
    const resas = new Set((etat.brut.reservations || []).filter((r) => r.dossier_id === idNoms).map((r) => r.id));
    const out = new Set();
    for (const l of etat.brut.reservations_nets || []) if (resas.has(l.reservation_id)) for (const [k, v] of Object.entries(l)) if (/^(?:nets?|marges?|commissions?|gains?)(?:_|$)/.test(k) && Number(v) > 0) out.add(Number(v));
    return out;
  }
  async function apresValidation(c, { dossierId = null, enregistre = null, entiteId = etat.entiteId, typeLie = null, ecran = null } = {}) {
    try {
      // Chargé après la validation seulement : ce code n'a rien à faire dans le premier affichage de l'écran.
      const { correctionsDepuisCarte, dossierDeLaCarte } = await import("../agent-apprendre.mjs");
      const id = dossierDeLaCarte(c, { dossierId });
      if (id && conv && !conv.dossier_id && lierDossierConversation(c, typeLie)) {
        const maj = await etat.store.agentMajConversation(conv.id, { dossier_id: id });
        conversations = (conversations || []).map((x) => (x.id === maj.id ? { ...x, ...maj } : x));
        conv = conversations.find((x) => x.id === maj.id) || { ...conv, ...maj };
        const tete = colonneFil.querySelector(".agent-fil-tete");
        if (tete) tete.replaceWith(enTete());
      }
      // Les noms du client à masquer : ceux du dossier de la carte, ou du dossier déjà relié à la conversation (réponse au client).
      const idNoms = id || (conv && conv.dossier_id);
      // `ecran` : ce que « Vérifier avant » a fait de chaque service (prix_saisi), pour distinguer un prix tapé d'un recalcul.
      const vu = enregistre || (c.genre === "dossier" && id ? { reservations: etat.db.reservations.filter((r) => r.dossier_id === id), ...(ecran ? { ecran } : {}) } : null);
      const lignes = correctionsDepuisCarte(c, vu, { ...nomsAMasquer(c, idNoms), nets: idNoms ? netsDuDossier(idNoms) : new Set() });
      if (lignes.length && (await etat.store.agentNoterApprentissages(entiteId, c.id, lignes))) toast(lignes.length === 1 ? tr("Correction notée : l'assistant s'en servira la prochaine fois.") : tr("{n} corrections notées : l'assistant s'en servira la prochaine fois.", { n: lignes.length }));
    } catch (err) {
      console.error("agent : après la validation", err);
    }
  }

  // Conversation ouverte depuis l'écran WhatsApp (migration 61) : le dossier validé se relie à la conversation WhatsApp, avec son client
  // (et l'entreprise si elle était à trier). Une panne ici ne gêne jamais la validation ; elle est dite.
  // `choisie` : la conversation au nom du client reprise dans « Vérifier avant » (« Reprendre ce numéro »), quand la conversation de
  // l'Assistant n'est pas liée à WhatsApp (la conversation est restée sans client ni dossier).
  async function relierWhatsApp(dossier, choisie = null) {
    const waId = (conv && conv.whatsapp_conversation_id) || choisie;
    if (!waId) return;
    try {
      // Relue en base juste avant : quelqu'un a pu la relier ou la ranger ailleurs pendant la conversation avec l'Assistant.
      const wc = etat.store.whatsappConversation ? await etat.store.whatsappConversation(waId) : null;
      const { action, patch } = liaisonApresDossier(wc, dossier, etat.entiteId);
      if (action === "rien") return;
      if (action === "demander" && !(await confirmer(tr("Remplacer le dossier relié ? La conversation WhatsApp est déjà reliée à un autre client ou un autre dossier. Elle sera reliée au dossier {ref}.", { ref: dossier.ref || "" }), tr("Remplacer"), true))) return;
      await modifier("whatsapp_conversations", waId, patch);
      toast(tr("Conversation WhatsApp reliée au dossier {ref}.", { ref: dossier.ref || "" }));
    } catch (err) {
      toast(tr("Dossier créé, mais la conversation WhatsApp n'a pas pu être reliée : {message}", { message: err.message }), true);
    }
  }

  // L'entreprise visée par une carte « service » (le dossier) ou « modification » (le service), quand elle n'est pas l'entreprise active.
  function entiteVisee(c) {
    const d = c.donnees || {};
    if (c.genre === "reservation") return ((etat.brut.dossiers || []).find((x) => x.id === d.dossier_id) || {}).entite_id || (d.service || {}).entite_id || null;
    if (c.genre === "modification") return ((etat.brut.reservations || []).find((x) => x.id === d.reservation_id) || {}).entite_id || d.entite_id || null;
    return null;
  }
  const refusDroit = (id) => ({ ok: false, motif: tr("Votre rôle ne permet pas de modifier un dossier chez {nom}. Rien n'a été enregistré.", { nom: libelleEntreprise(id) }) });
  // Écrire dans l'entreprise `id` le temps de `fn`, puis revenir. Refus sans rien écrire si la personne n'y écrit pas de dossiers.
  async function dansEntreprise(id, fn) {
    const origine = etat.entiteId;
    if (!id || id === origine) return fn();
    if (!permissionsDe(id).includes("dossiers.ecrire")) return refusDroit(id);
    changerEntite(id, { naviguer: false });
    try {
      return await fn();
    } finally {
      if (etat.entiteId !== origine) changerEntite(origine, { naviguer: false });
    }
  }
  // Même chose pour une fenêtre « Vérifier avant » : bascule, attend l'import du formulaire, ouvre la fenêtre et revient dans son rappel de
  // fermeture. Refus sans rien ouvrir si la personne n'écrit pas de dossiers dans l'entreprise visée.
  function dansFenetre(id, ouvrir) {
    if (id && id !== etat.entiteId && !permissionsDe(id).includes("dossiers.ecrire")) return void toast(refusDroit(id).motif, true);
    return ouvrirDansEntreprise({ id, origine: etat.entiteId, changer: changerSansNaviguer, charger: () => import("./reservations.mjs"), ouvrir });
  }

  // ---- Valider d'un geste ---------------------------------------------------------------------------------------------------------
  // Chaque genre passe par le code habituel de l'outil, sans le montrer ; un motif d'arrêt reste sur la carte. Rend true si c'est enregistré.
  async function valider(c, { seule = true } = {}) {
    if (enValidation.has(c.id)) return false;
    enValidation.add(c.id);
    majOccupe();
    try {
      // Déjà enregistrée (la base n'a pas pu la noter validée) : rien n'est recréé, la carte est seulement notée validée.
      if (faite(c.id)) return await marquerValidee(c);
      return await validerUneFois(c, { seule });
    } finally {
      enValidation.delete(c.id);
      majOccupe();
      // La carte redessinée pendant l'enregistrement (motif) avait son bouton en attente : elle se redessine, bouton rendu.
      const actuelle = fil.cartes.find((x) => x.id === c.id);
      if (actuelle && actuelle.statut === "proposee") redessiner(actuelle);
      // La personne a quitté l'écran pendant la validation : l'écran affiché maintenant redessine la carte et relit le fil.
      if (!racine.isConnected && vueActive) vueActive.carteChangee(c.id);
    }
  }
  async function validerUneFois(c, { seule }) {
    motifs.delete(c.id);
    // La carte se prend dans la base avant tout enregistrement : prise ailleurs (autre onglet, autre appareil, autre personne) ou déjà
    // validée, rien n'est créé ; le motif dit qui la tient (migration 133).
    let prise = false;
    try {
      prise = await prendreCarte(c);
    } catch (err) {
      motifs.set(c.id, { motif: err.message, entreprise: null });
      redessiner(c);
      if (seule) toast(err.message, true);
      return false;
    }
    if (prise !== true) {
      motifs.set(c.id, { motif: prise, entreprise: null });
      redessiner(c);
      if (seule) toast(prise, true);
      return false;
    }
    tenir(c);
    let r = { ok: false, motif: "" };
    // Un numéro de vol lu sur une pièce jointe (la fonction ne peut pas le relire) se vérifie dans la fenêtre : jamais validé d'un geste.
    const volAVerifier = (c.avertissements || []).includes("vol_piece_jointe");
    // Contrôle final juste avant d'écrire (migration 133) : toujours proposée et prise par moi, sinon rien n'est écrit.
    const avantCreer = () => controleAvantEcriture(c);
    try {
      const arret = await avantCreer();
      if (arret) r = { ok: false, motif: arret, perdue: true };
      else if (c.genre === "annulation") r = await (await chargerGroupes()).validerAnnulation(c, { seule, motifCarte });
      else if (c.genre === "meteo" || c.genre === "rappels") r = { ok: true };
      // La correction et la carte s'écrivent ensemble dans la base (migrations 301 et 302) ; jamais par « Tout valider ».
      else if (GENRES_CORRECTION.includes(c.genre)) r = !seule ? { ok: false, motif: tr("Cette carte se valide une par une, sur elle-même.") } : await (await chargerCorrections()).ecrireCorrection(c, ctxCorrections());
      else if (c.genre === "procedure") r = await enregistrerProcedure(c, textesSaisis);
      else if (c.genre === "reglage") r = await (await chargerOutil()).appliquerOutil(c, textesSaisis);
      else if (c.genre === "argent") {
        // L'argent et la carte s'écrivent ensemble dans la base (agent_argent, migration 263) ; jamais par « Tout valider » (VALIDABLES).
        r = !seule || remplacee(c) ? { ok: false, motif: tr("Cette carte se valide une par une, sur elle-même.") } : await (moduleArgent || (moduleArgent = await import("./agent-argent.mjs"))).ecrireArgent(c);
        if (!r.ok && !r.motif) r = { ...r, motif: motifCarte(r.refus) };
      }
      else if (c.genre === "dossier" && dossierDepasse(c)) r = { ok: false, motif: tr("Cette carte est remplacée par une carte plus récente : validez la dernière.") };
      else if (volAVerifier) r = { ok: false, motif: tr("Numéro de vol lu sur une pièce jointe : vérifiez-le avec « Vérifier avant ».") };
      // Un prix refusé ne se valide jamais d'un geste, quel que soit le bouton : le tarif du catalogue ne le remplace pas en silence.
      else if (c.genre === "dossier" && !estCourse(c) && (donneesCarte(c).services || []).some(prixRefuse)) r = { ok: false, motif: tr(PRIX_A_REDONNER) };
      else if (c.genre === "reservation" && prixRefuse(donneesReservation(c).service)) r = { ok: false, motif: tr("Un prix a été refusé : ouvrez « Vérifier avant ».") };
      else if (c.genre === "modification" && c.donnees && c.donnees.option && c.donnees.option.refuse) r = { ok: false, motif: tr("Un prix a été refusé : ouvrez « Vérifier avant ».") };
      // Plus de sièges que d'enfants et de bébés (relecture de la PR 315) : jamais validé d'un geste, Nani confirme dans la fiche.
      else if (siegesAVerifier(c)) r = { ok: false, motif: tr("Plus de sièges enfant ou bébé que d'enfants et de bébés : vérifiez avec « Vérifier avant ».") };
      // Un enfant ou un bébé sans choix des sièges (Jérémy, 22.11.2026) : jamais validé d'un geste ; la fiche, elle, exige le choix.
      else if (["dossier", "reservation"].includes(c.genre) && sansProgramme(c.genre === "dossier" ? donneesCarte(c).services : [donneesReservation(c).service]).length) r = { ok: false, motif: tr(PROGRAMME_A_DIRE) };
      else if (c.genre === "reservation" && retourSansPrix(donneesReservation(c).retour)) r = { ok: false, motif: tr(PRIX_RETOUR_A_DIRE) };
      else if (siegesAChoisir(c)) r = { ok: false, motif: tr("Un enfant ou un bébé voyage : child seat, baby seat ou aucun siège ? Demandez-le au client, ou choisissez avec « Vérifier avant ».") };
      // Un prix du client sous le net (revue de la PR 307) : jamais validé d'un geste.
      // Un transfert sans pickup ou sans dépose (relecture de la PR 332) : jamais validé d'un geste, rien n'est deviné.
      else if (lieuxCarte(c).length) r = { ok: false, motif: tr("Pickup ou drop-off à compléter : remplissez le champ sur la carte.") };
      else if ((c.avertissements || []).includes("prix_sous_net")) r = { ok: false, motif: tr("Le prix écrit par le client est au niveau du net ou en dessous : fixez-le avec « Vérifier avant ».") };
      else if (estCourse(c)) r = !confirmationPermise() ? { ok: false, motif: tr("Une course depuis une confirmation se crée par une administratrice.") } : !ressembleAConfirmation(c.donnees.course.texte || "", { aujourdhui: aujourdhui() }) ? { ok: false, motif: tr("Ce texte n'est pas une confirmation de course : c'est une demande de client.") } : await (await import("./confirmation.mjs")).ouvrirConfirmation(c.donnees.course.texte || "", { auto: true, avantCreer });
      // Migration 72 : une demande du site de ce client a déjà son dossier (moins de 30 jours) ? Nani dit « Créer quand même » ou rien n'est créé.
      else if (c.genre === "dossier" && !(await (await import("./demandes-whatsapp.mjs")).accordAvantDossier(donneesCarte(c), { whatsappId: conv && conv.whatsapp_conversation_id }))) r = { ok: false, motif: tr("Aucun dossier créé.") };
      else if (c.genre === "dossier" && carteUnifiee(c.donnees)) r = await validerUnifie(c, { donnees: donneesCarte(c), libelleEntreprise, whatsappLie: await conversationWaLiee(), avantCreer });
      else if (c.genre === "dossier") r = await (await import("./demande.mjs")).ouvrirDemande(null, await preparationComplete({ ...c, donnees: donneesCarte(c) }), { auto: true, titre: c.titre, surCree: () => {}, whatsappLie: await conversationWaLiee(), avantCreer });
      // Un service ajouté ou modifié dans un dossier de l'autre entreprise (espace unifié) : écrit dans l'entreprise du dossier visé, avec ses
      // tarifs, après contrôle du droit. Sans entreprise visée, comme avant.
      else if (c.genre === "reservation") r = await dansEntreprise(entiteVisee(c), () => ajouterParCarte({ ...c, donnees: donneesReservation(c) }, tr("Service ajouté au dossier."), { avantEnregistrer: avantCreer }));
      else if (c.genre === "modification") {
        r = await dansEntreprise(entiteVisee(c), () => {
          const ancienne = etat.db.reservations.find((x) => x.id === c.donnees.reservation_id);
          // Les notes d'avant : une remarque retouchée s'apprend par ce qui a été ajouté (agent-apprendre.mjs).
          return ancienne ? enregistrerReservation(reservationModifiee(ancienne, c.donnees), tr("Service modifié."), ancienne, { avantEnregistrer: avantCreer }).then((x) => (x && x.ok ? { ...x, notesAvant: String(ancienne.notes || "") } : x)) : { ok: false, motif: tr("Ce service n'existe plus.") };
        });
      } else if (c.genre === "temps") r = await ajouterTemps(c, { avantCreer });
    } catch (err) {
      r = { ok: false, motif: err.message };
    }
    lacher(c);
    if (r && r.ok && r.retourManquant) toast(tr("L'aller est ajouté, pas le retour ({motif}) : ajoutez-le depuis le dossier.", { motif: String(r.retourManquant).replace(/[.\s]+$/, "") }), true);
    if (!r || !r.ok) {
      // Rien n'est enregistré : la carte se rend (seulement si elle est encore à moi), elle peut être validée de nouveau.
      await etat.store.agentRendreCarte(c.id).catch((err) => console.error("agent : rendre la carte", err));
      motifs.set(c.id, { motif: (r && r.motif) || tr("Rien n'a été enregistré."), entreprise: (r && r.entreprise) || null });
      redessiner(c);
      if (seule) toast((r && r.motif) || tr("Rien n'a été enregistré."), true);
      return false;
    }
    if (["argent", "procedure", "reglage"].includes(c.genre) || GENRES_GROUPES.includes(c.genre) || GENRES_CORRECTION.includes(c.genre)) await marquerValidee(c);
    else await noterReussite(c, r);
    return true;
  }
  // Une carte enregistrée : la conversation se relie au dossier et les corrections sont gardées (apresValidation), puis la carte est validée.
  // La carte est notée validée dès que quelque chose est enregistré, avant les suites (WhatsApp, demandes, apprentissages) : une carte qui
  // a produit un dossier ne se reprend plus, même si une suite échoue ou si sa prise expire (relecture de la PR 337). Si la base refuse,
  // l'écran et l'onglet s'en souviennent (noterFaite) et un nouveau tap ne fait que réessayer de la noter.
  async function marquerValidee(c) {
    lacher(c);
    noterFaite(c.id);
    try {
      await decider(c, "validee");
      return true;
    } catch (err) {
      console.error("agent : noter la carte validée", err);
      toast(tr("Enregistré, mais la carte n'a pas pu être notée validée : touchez de nouveau le bouton pour la noter, rien ne sera recréé."), true);
      return false;
    }
  }
  async function noterReussite(c, r) {
    const dossier = r.dossier || (r.fait && r.fait.dossier) || null;
    if (dossier) resultats.set(c.id, { dossier, course: r.fait || null, dossiers: r.dossiers || null });
    await marquerValidee(c);
    // Le contact WhatsApp lié, relu en base (revue PR 298) : l'apporteur ne se pose que s'il est toujours de type « apporteur ».
    const typeLie = await typeContactLie();
    if (dossier && c.genre === "dossier" && !estCourse(c) && c.donnees && c.donnees.apporteur) {
      if (typeLie === "apporteur") await noterApporteur(c.donnees.apporteur, r.dossiers || [dossier]);
      else toast(tr("Dossier créé sans apporteur : le contact WhatsApp n'est plus noté comme apporteur."));
    }
    if (dossier && c.genre === "dossier") await relierWhatsApp(dossier, r.whatsappId || null);
    // Migration 72 : la demande du site « nouvelle » du même numéro passe « confirmée » avec ce dossier (views/demandes-whatsapp.mjs).
    if (dossier && c.genre === "dossier") await (await import("./demandes-whatsapp.mjs")).relierDemandesApresDossier(r.dossiers || [dossier]);
    if (r.fait) blocBooking = (await import("./confirmation.mjs")).blocBookingConfirmation;
    const res = r.reservation || null;
    // Espace unifié : chaque dossier créé garde ses apprentissages dans son entreprise, avec seulement ses services.
    if (r.dossiers && c.genre === "dossier" && carteUnifiee(c.donnees)) {
      const donnees = donneesCarte(c);
      const origine = etat.entiteId;
      for (const d of [dossier, ...r.dossiers.filter((x) => x !== dossier)]) {
        changerSansNaviguer(d.entite_id);
        try {
          await apresValidation(carteDeLEntreprise(c, donnees, d.entite_id), { dossierId: d.id, entiteId: d.entite_id, typeLie });
        } finally {
          changerSansNaviguer(origine);
        }
      }
    } else await apresValidation(c, { dossierId: (dossier && dossier.id) || (res && res.dossier_id) || null, enregistre: res ? { reservation: res, ...(typeof r.notesAvant === "string" ? { notesAvant: r.notesAvant } : {}) } : null, ecran: Array.isArray(r.ecran) ? r.ecran : null, typeLie });
    // Les suites faites : la carte se redessine avec ce qu'elles ont ajouté (Booking confirmation d'une course).
    const maj = fil.cartes.find((x) => x.id === c.id);
    if (maj) redessiner(maj);
    await noterDefaire(c, r);
  }

  // La conversation WhatsApp liée, relue en base (son numéro complète celui de la carte) : null sans liaison ou en cas de panne. Même condition
  // que le serveur (index.ts, PR 355) : rangée dans l'entreprise de l'Assistant, ou à trier chez Secret et Taxi ; jamais un apporteur.
  async function conversationWaLiee() {
    const waId = conv && conv.whatsapp_conversation_id;
    if (!waId) return null;
    let wc = null;
    try {
      wc = (etat.store.whatsappConversation ? await etat.store.whatsappConversation(waId) : null) || (etat.brut.whatsapp_conversations || []).find((x) => x.id === waId) || null;
    } catch (err) {
      console.error("agent : conversation WhatsApp liée", err);
      wc = (etat.brut.whatsapp_conversations || []).find((x) => x.id === waId) || null;
    }
    // Lot L10 : l'entreprise active est-elle du numéro (whatsapp_compte_entites) ?
    const duNumero = !!marqueEntite((etat.brut.entites || []).find((e) => e.id === etat.entiteId) || null);
    return wc && conversationDansEntreprise(wc, etat.entiteId, duNumero) && !apporteurConfirme(wc) ? wc : null;
  }
  // Le type du contact de la conversation WhatsApp liée, relu en base : null sans liaison, illisible ou sans type.
  async function typeContactLie() {
    const waId = conv && conv.whatsapp_conversation_id;
    if (!waId || !etat.store.whatsappConversation) return null;
    try {
      const wc = await etat.store.whatsappConversation(waId);
      return apporteurConfirme(wc) ? "apporteur" : (wc && wc.type_contact) || null;
    } catch (err) {
      console.error("agent : type du contact WhatsApp", err);
      return null;
    }
  }
  // Carte d'un apporteur (PR D) : chaque dossier créé reçoit la fiche apporteur de sa propre entreprise (apporteurs-calc.mjs, poseApporteur),
  // après sa création. Un refus de la base (controler_apporteur_dossier, droits) laisse le dossier créé, sans apporteur : un message discret,
  // jamais la corbeille.
  async function noterApporteur(apporteur, dossiers) {
    for (const { dossier, apporteur_id } of poseApporteur(apporteur, dossiers, etat.brut.partenaires || [])) {
      try {
        await modifier("dossiers", dossier.id, { apporteur_id });
      } catch (err) {
        console.error("agent : apporteur du dossier", err);
        toast(tr("Dossier {ref} créé sans apporteur : {message}", { ref: dossier.ref || "", message: err.message }));
      }
    }
  }

  // « Tout valider » : les cartes en attente, dans l'ordre du fil. Celles qui passent sont validées, une carte qui échoue garde son motif.
  const barreTout = h("div", { class: "agent-tout-valider", hidden: true });
  function majToutValider() {
    const n = enAttente().length;
    barreTout.hidden = n < 2;
    barreTout.replaceChildren(h("button", { class: "principal", type: "button", onclick: (e) => toutValider(e.currentTarget) }, icone("coche", 18), tr("Tout valider ({n})", { n })));
  }
  async function toutValider(btn) {
    // AS-08 : la liste de ce qui sera créé, avant de créer plusieurs dossiers ou services d'un coup.
    const listees = enAttente();
    const liste = listees.map((c) => c.titre || tr("Proposition"));
    const aPart = averties().length;
    const reste = aPart ? ` ${tr("Les cartes avec un avertissement ({n}) restent à valider une par une.", { n: aPart })}` : "";
    if (!(await confirmer(tr("Valider ces {n} propositions ? {liste}.", { n: liste.length, liste: liste.join(", ") }) + reste, tr("Tout valider")))) return;
    btn.disabled = true;
    let faites = 0;
    let echecs = 0;
    // Seulement les cartes listées et encore à valider : une carte arrivée pendant la confirmation attend son tour.
    const encore = new Set(enAttente().map((c) => c.id));
    for (const c of listees.filter((x) => encore.has(x.id))) (await valider(c, { seule: false })) ? faites++ : echecs++;
    majToutValider();
    toast(echecs ? tr("{ok} validées, {ko} à reprendre : le motif est sur la carte.", { ok: faites, ko: echecs }) : tr("{ok} validées.", { ok: faites }), !!echecs);
  }

  // ---- Vérifier avant : la fenêtre habituelle, affichée ------------------------------------------------------------------------
  // « Vérifier avant » (relecture de la PR 337) : la carte se prend aussi à l'ouverture de la fenêtre, comme d'un geste. Prise ailleurs (autre
  // onglet, autre appareil, validation en cours) ou déjà enregistrée : la fenêtre ne s'ouvre pas. Fermée sans rien créer : la carte se rend.
  // La prise se renouvelle tant que la fenêtre est ouverte (tenir) ; l'enregistrement revérifie la prise juste avant d'écrire (avantCreer).
  async function prendrePourFenetre(c) {
    if (enValidation.has(c.id)) return false;
    const refus = (motif) => (motifs.set(c.id, { motif, entreprise: null }), redessiner(c), toast(motif, true), false);
    if (faite(c.id)) return refus(tr("Cette carte a déjà créé son dossier : rien n'est recréé."));
    let prise = false;
    try {
      prise = await prendreCarte(c);
    } catch (err) {
      return refus(err.message);
    }
    if (prise !== true) return refus(prise);
    tenir(c);
    return true;
  }
  // À la fermeture : rendue si rien n'a été créé (la création note la carte, noterFaite, avant la fin de la fenêtre).
  const rendreSiRien = (c) => () => setTimeout(() => {
    lacher(c);
    if (!faite(c.id)) etat.store.agentRendreCarte(c.id).catch((err) => console.error("agent : rendre la carte", err));
  }, 0);
  // Le contrôle final d'une fenêtre : le motif s'affiche dans la fenêtre, rien n'est écrit.
  const avantFenetre = (c) => () => controleAvantEcriture(c);
  async function ouvrirDossier(c, { champ = null } = {}) {
    // Migration 72 : même accord qu'à la validation d'un geste avant un second dossier pour ce client.
    if (!(await (await import("./demandes-whatsapp.mjs")).accordAvantDossier(donneesCarte(c), { whatsappId: conv && conv.whatsapp_conversation_id }))) return;
    if (!(await prendrePourFenetre(c))) return;
    // Les entreprises corrigées d'un tap comptent aussi dans la fenêtre.
    const vue = { ...c, donnees: donneesCarte(c) };
    // `services` : ce que l'écran a fait de chaque service (prix tapé à la place de celui du catalogue), pour les apprentissages.
    const ouverte = (await import("./demande.mjs")).ouvrirDemande(null, await preparationComplete(vue), { titre: c.titre, whatsappLie: await conversationWaLiee(), surCree: ({ dossier, services, whatsappId }) => noterReussite(c, { ok: true, dossier, ecran: services, whatsappId }), ferme: rendreSiRien(c), avantCreer: avantFenetre(c) });
    if (!ouverte) rendreSiRien(c)();
    else if (champ) placerSurChamp(champ);
  }
  // « Compléter » (AS-08) : le curseur dans le champ qui manque, dès que la fiche l'affiche (elle se construit après les hôtels lus).
  function placerSurChamp(champ, essais = 20) {
    const cible = champ.champ === "nom" ? document.getElementById("dem-nom") : [...document.querySelectorAll('.modal input[id^="svc"][id$="-prix"]')].find((x) => x.value === "");
    if (cible) return cible.focus();
    if (essais > 0) setTimeout(() => placerSurChamp(champ, essais - 1), 50);
  }
  async function ouvrirCourse(c) {
    // Même règle que la validation d'un geste (et que l'ancien écran) : une course depuis une confirmation se crée par une administratrice.
    if (!confirmationPermise()) return toast(tr("Une course depuis une confirmation se crée par une administratrice."), true);
    if (!(await prendrePourFenetre(c))) return;
    (await import("./confirmation.mjs")).ouvrirConfirmation(c.donnees.course.texte || "", { surCree: (fait) => noterReussite(c, { ok: true, fait }), ferme: rendreSiRien(c), avantCreer: avantFenetre(c) });
  }
  // Service et modification (relecture de la PR 366) : la carte se prend aussi à l'ouverture de la fenêtre, se renouvelle tant qu'elle est
  // ouverte, se revérifie avant d'écrire et se rend à la fermeture sans enregistrement.
  async function ouvrirReservation(c) {
    const id = entiteVisee(c);
    if (id && id !== etat.entiteId && !permissionsDe(id).includes("dossiers.ecrire")) return void toast(refusDroit(id).motif, true);
    // Le retour d'un aller-retour s'écrit après l'aller, sans fenêtre : son prix et son programme se disent sur la carte d'abord.
    const vuAvant = donneesReservation(c);
    const manqueRetour = retourSansPrix(vuAvant.retour) ? tr(PRIX_RETOUR_A_DIRE) : vuAvant.retour && sansProgramme([vuAvant.retour]).length ? tr(PROGRAMME_A_DIRE) : "";
    if (manqueRetour) return void toast(manqueRetour, true);
    if (!(await prendrePourFenetre(c))) return;
    return dansFenetre(id, ({ formulaireReservation }, revenir) => {
      // « Annuler » rend null : la carte reste à valider. La fermeture ramène dans l'entreprise de la conversation.
      const ferme = modal(tr("Nouvelle réservation"), formulaireReservation(avecDecisions(reservationDepuisCarte(donneesReservation(c), optionsCarte(c)), donneesReservation(c)), async (res) => {
        if (!res) return ferme();
        // L'aller-retour de la carte : le retour s'écrit ici, tant que la fenêtre est dans l'entreprise du dossier.
        const vu = donneesReservation(c);
        const retour = vu.retour ? await enregistrerReservation(reservationDeLaCarte({ ...c, donnees: { ...vu, service: vu.retour } }), tr("Service ajouté au dossier.")) : null;
        ferme();
        if (retour && !retour.ok) toast(tr("L'aller est ajouté, pas le retour ({motif}) : ajoutez-le depuis le dossier.", { motif: String(retour.motif).replace(/[.\s]+$/, "") }), true);
        else toast(tr("Service ajouté au dossier."));
        await noterReussite(c, { ok: true, reservation: res });
      }, { carte: true, avantEnregistrer: avantFenetre(c) }), { ferme: () => (rendreSiRien(c)(), revenir()) });
      return true;
    });
  }
  async function ouvrirModification(c) {
    const id = entiteVisee(c);
    if (id && id !== etat.entiteId && !permissionsDe(id).includes("dossiers.ecrire")) return void toast(refusDroit(id).motif, true);
    if (!etat.db.reservations.some((x) => x.id === c.donnees.reservation_id) && !id) return void toast(tr("Ce service n'existe plus."), true);
    if (!(await prendrePourFenetre(c))) return;
    return dansFenetre(id, ({ formulaireReservation }, revenir) => {
      const r = etat.db.reservations.find((x) => x.id === c.donnees.reservation_id);
      if (!r) return void (rendreSiRien(c)(), toast(tr("Ce service n'existe plus."), true)), false;
      // La base de la fusion est la ligne d'origine (relecture de la PR 315) : une modification concurrente n'efface pas le changement proposé.
      const ferme = modal(tr("Modifier la réservation"), formulaireReservation(reservationModifiee(r, c.donnees), async (res) => {
        ferme();
        if (!res) return;
        toast(tr("Service modifié."));
        await noterReussite(c, { ok: true, reservation: { ...res, dossier_id: res.dossier_id || r.dossier_id }, notesAvant: String(r.notes || "") });
      }, { base: r, avantEnregistrer: avantFenetre(c) }), { ferme: () => (rendreSiRien(c)(), revenir()) });
      return true;
    });
  }

  // Le formulaire de réservation habituel, rempli et envoyé sans être montré : ses contrôles, la facture qui suit, les questions qu'il pose
  // (annulation d'un service facturé…) restent les siens. Un champ refusé, ou rien d'enregistré, devient le motif de la carte.


  // Une durée donnée dans la conversation entre dans la table de référence, confirmée (Nani l'a donnée elle-même).
  async function ajouterTemps(c, { avantCreer = null } = {}) {
    const d = c.donnees;
    try {
      // Migration 133 : la carte revérifiée juste avant d'écrire.
      const arret = avantCreer ? await avantCreer() : null;
      if (arret) return { ok: false, motif: arret };
      // La table des temps (agent-temps.mjs) ne se charge qu'à cet ajout : elle n'a rien à faire dans le premier affichage de l'écran.
      const { clePaire } = await import("../agent-temps.mjs");
      await etat.store.enregistrerTempsTrajets(etat.entiteId, [{ de: d.de, vers: d.vers, cle: clePaire(d.de, d.vers), mode: "route", duree_min: d.duree_min, ferry: !!d.ferry, marge_min: d.marge_min || 0, source: d.source || "", source_date: new Date().toISOString().slice(0, 10), a_verifier: false, origine: "agent" }]);
      toast(tr("Durée ajoutée à la table des temps de trajet."));
      return { ok: true };
    } catch (err) {
      return { ok: false, motif: err.message };
    }
  }
  // Carte « reglage » : appliquée par les écritures habituelles de l'outil (réglages de l'entreprise, fiche du tarif), sous les droits RLS.
  async function appliquerReglage(c) {
    const retouche = textesSaisis.has(`${c.id}:valeur`) ? textesSaisis.get(`${c.id}:valeur`).trim() : null;
    if (retouche === "") return void toast(tr("Un texte est vide : écrivez-le ou écartez la carte."), true);
    const d = retouche === null ? c.donnees || {} : { ...c.donnees, valeur: retouche };
    try {
      const module = await chargerOutil();
      if (d.sujet === "catalogue") {
        const p = (etat.db.prestations || []).find((x) => x.id === d.cible_id);
        const r = prestationModifiee(p, d);
        if (!r.ok) return toast(r.erreur === "change" ? tr("Ce tarif a changé depuis la proposition : demandez à l'assistant de la refaire.") : tr("Ce changement ne peut pas s'appliquer."), true);
        await modifier("prestations", p.id, r.patch);
      } else {
        const nouvelId = module.idMessage(c);
        const r = reglageApplique(reglages(), d, { nouvelId });
        if (!r.ok) return toast(r.erreur === "change" ? tr("Ce réglage a changé depuis la proposition : demandez à l'assistant de la refaire.") : tr("Ce changement ne peut pas s'appliquer."), true);
        // Ce qui est vraiment écrit (texte retouché compris) part au journal, pour « Annuler ».
        await enregistrerReglages(module.noterJournal(r.valeur, { carte: c.id, le: new Date().toISOString(), changements: module.changementsAnciens(d, { nouvelId }) }));
      }
      toast(tr("Changement appliqué."));
      await decider(c, "validee");
    } catch (err) {
      toast(err.message, true);
    }
  }
  // Carte « amelioration » : envoyée telle que relue dans la carte (titre et texte), par la fonction « ameliorations ».
  async function demanderAmelioration(c, titre, texte, bouton, { forcer = false } = {}) {
    if (bouton) bouton.disabled = true;
    const r = await etat.store.demanderAmelioration({ entite_id: etat.entiteId, carte_id: c.id, titre, texte, ...(forcer ? { forcer: true } : {}) });
    if (bouton) bouton.disabled = false;
    // Une autre personne avait commencé à envoyer cette demande sans terminer (prise expirée, migration 133) : reprise seulement en le sachant.
    if (r && r.erreur === "carte_expiree" && !forcer) {
      const qui = quiEst(r.par);
      const minutes = Math.max(2, Math.round((Date.now() - Date.parse(r.depuis || "")) / 60000) || 2);
      if (await confirmer(tr("{qui} a commencé à valider cette carte il y a {n} min sans terminer. La reprendre ? Si {qui} enregistre ensuite de son côté, ce sera refusé : rien ne sera créé deux fois.", { qui, n: minutes }), tr("Reprendre la carte"))) return demanderAmelioration(c, titre, texte, bouton, { forcer: true });
      return toast(tr("Carte laissée à {qui} : rien n'a été enregistré.", { qui }), true);
    }
    if (!r || r.erreur) {
      const motifs = r && r.motifs ? r.motifs.map((m) => tr(MOTIFS_TEXTE[m] || N_("un texte refusé"))).join(", ") : "";
      return toast(`${tr(ERREURS_AMELIORATION[r && r.erreur] || N_("La demande n'est pas partie."))}${motifs ? ` (${motifs})` : ""}`, true);
    }
    ameliorations = [r.amelioration, ...(ameliorations || []).filter((a) => a.id !== r.amelioration.id)];
    // Issue créée mais carte pas notée validée (relecture n° 4) : la carte reste affichée « envoyée, à confirmer » ; elle ne renverra rien.
    if (r.a_confirmer) {
      motifs.set(c.id, { motif: tr("Envoyée, à confirmer : la demande est partie, mais la carte n'a pas pu être notée envoyée. Rien ne repartira en double."), entreprise: null });
      toast(tr("Demande envoyée, carte à confirmer : rien ne repartira en double."), true);
      ameliorations = [r.amelioration, ...(ameliorations || []).filter((a) => a.id !== r.amelioration.id)];
      dessinerListe();
      return redessiner(c);
    }
    toast(tr("Demande envoyée : vous verrez son avancement ici."));
    const maj = r.carte || { ...c, statut: "validee" };
    fil.cartes = fil.cartes.map((x) => (x.id === maj.id ? maj : x));
    await rafraichirAttente();
    dessinerListe();
    redessiner(maj);
  }
  async function copier(c, texte) {
    try {
      await navigator.clipboard.writeText(texte);
      toast(tr("Réponse copiée : collez-la dans WhatsApp."));
      await apresValidation(c, { enregistre: { message: texte } });
      await decider(c, "validee");
    } catch {
      toast(tr("Copie impossible : sélectionnez le texte et copiez-le."), true);
    }
  }

  // Une demande ou une course qui relève d'une autre entreprise : on y passe, le message attend dans une nouvelle conversation.
  function passerA(entreprise, texte) {
    try {
      if (texte) sessionStorage.setItem(CLE_BROUILLON, texte);
    } catch {
      // stockage refusé : le message reste à recoller
    }
    changerEntite(entreprise.id, { naviguer: false });
    location.hash = "#/agent/nouvelle";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
  // « Transfer request » du site VIP Taxi Lanta collée ailleurs : le dossier se crée chez Taxi, comme avant dans « Coller une demande ».
  function bandeauAutreEntreprise() {
    const premier = (fil.messages || []).find((m) => m.role === "user");
    const t = premier ? texteDe(premier) : "";
    if (!t || !demandeDeTaxi(t, lireMessage(t, aujourdhui()))) return null;
    const taxi = entrepriseTaxi(entitesAccessibles(), (id) => etat.brut.reglages[id], etat.entiteId);
    if (!taxi) return null;
    return h("div", { class: "bandeau-info agent-bascule", role: "status" }, h("p", null, tr("Demande de transfert du site de {nom} : le dossier se crée dans {nom}.", { nom: taxi.nom })), h("button", { class: "principal petit", type: "button", onclick: () => passerA(taxi, t) }, tr("Passer à {nom}", { nom: taxi.nom })));
  }
  const texteDe = (m) => (typeof m.contenu === "string" ? m.contenu : Array.isArray(m.contenu) ? m.contenu.filter((b) => b && b.type === "text").map((b) => b.text).join("\n") : "");

  // Contrat de routeur (app.mjs, session WhatsApp) : un changement d'adresse dans l'Assistant se fait sur place, sans refaire la liste ni
  // fermer le canal ; une demande d'actualisation relit sans redessiner. Rendent false quand l'écran ne peut pas le prendre (le routeur refait
  // alors l'écran, qui reste correct grâce à la mémoire hors de l'écran).
  racine.naviguer = (hash) => {
    const m = /^#\/agent(?:\/([\w-]+))?$/.exec(hash || "");
    if (!m || !racine.isConnected) return false;
    const id = m[1] || "";
    if (!id) {
      adressePoussee = false;
      if (racine.classList.contains("avec-fil")) montrerListe();
      return true;
    }
    if (id === "nouvelle") return void ouvrir(""), true;
    if (!(conversations || []).some((c) => c.id === id)) return false;
    if (id !== idOuvert || !racine.classList.contains("avec-fil") || !conv || conv.id !== id) ouvrir(id);
    return true;
  };
  racine.actualiser = () => {
    if (!racine.isConnected) return false;
    planifierRelecture(100);
    return true;
  };
  vueActive = {
    quitter: () => racine.isConnected && sauverConversation(),
    carteChangee: (id) => {
      if (!racine.isConnected) return;
      const c = fil.cartes.find((x) => x.id === id);
      if (c) redessiner(c);
      planifierRelecture();
    },
  };
  dessinerListe();
  if (idOuvert) await ouvrir(idOuvert === "nouvelle" ? "" : idOuvert);
  // Téléphone (maquette D) : l'Assistant s'ouvre sur une nouvelle conversation, la liste est derrière « Conversations ».
  // Une fois la liste choisie (« Conversations »), elle reste à l'écran quand il se redessine, jusqu'à la prochaine conversation ouverte.
  else if (!listeChoisie && matchMedia("not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches) await ouvrir("");
  else if (!matchMedia("not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches) {
    // Ordinateur : le fil d'une nouvelle conversation est prêt à droite.
    colonneFil.replaceChildren(enTete(), zoneFil, formulaire);
    zoneFil.replaceChildren(suggestions());
    // Le brouillon et les pièces d'une nouvelle conversation, gardés pendant qu'on était ailleurs.
    restaurerSaisie();
  }
  return racine;
}
