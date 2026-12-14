// Écran « WhatsApp » (#/whatsapp, migrations 58 et 59) : la boîte du numéro de Nani, un seul pour Secret et VIP Taxi Lanta.
// Nani répond depuis son app WhatsApp Business : ici elle lit, range la conversation dans la bonne entreprise d'un tap, relie le client et
// surtout copie la réponse préparée par l'agent, puis ouvre la conversation dans WhatsApp. L'envoi depuis Gestion reste secondaire.
// Téléphone : la liste, puis la conversation en plein écran avec retour, le bouton Copier en bas sous le pouce. Ordinateur : liste à gauche,
// conversation à droite (même mise en page que l'onglet Assistant).
// Réservé aux administrateurs de Secret et de Taxi (la base l'impose, le menu aussi) : Mook ne voit ni l'écran ni le menu.
// Une notification ouvre « #/whatsapp?c=<conversation>&entite=<entreprise> » : app.mjs passe dans l'entreprise, l'écran ouvre la conversation.
import { coordonnees } from "../variables-agence-calc.mjs";
import { etat, modifier, entitesAccessibles, estSuperAdmin, estAdmin, permissionsDe, droitsWhatsAppEnBase, voitToutDans, nomClient, naviguer, changerEntite, reglagesDe, resumeDossierDans, chargerDocumentsDe } from "../etat.mjs";
import { h, toast, confirmer, icone, puces, modal, champ, squelette } from "../ui.mjs";
import { formatMontant, aujourdhui } from "../calc.mjs";
import { clientPourFaits, dossierPourFaits, faitsClient } from "../whatsapp-faits-calc.mjs";
import { tr, N_, langueActive, localeActive } from "../i18n.mjs";
import { quand, bloquantsReponse, resteBloque, agentActif, CONTROLE_IMPOSSIBLE, MONTANT_MASQUE } from "../agent-calc.mjs";
import {
  CLE_DEMANDE_AGENT, modeDossier, paiementSignale, MOTIFS_PAIEMENT, lignesResume, tachesPromesse, piecesProposees, basculerPiece, PIECES_MAX, resumeEnRetard,
} from "../whatsapp-suivi-calc.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { ecritConversation, avertissementsVisibles } from "../espace-unifie-calc.mjs";
import { directCoupe } from "../direct-reprise-calc.mjs";
import {
  marqueEntite, etiquetteEntreprise, clesDuNumero, filtresEntreprisesEcran, lecteurWhatsApp, trierConversations, filtrerConversations, nonLue, estArchivee, estEpinglee, chiffresFiltres, filtreDeDepart, FILTRES, propositionsCourantes,
  etatConversation, nomConversation, numeroAffiche, lienWhatsApp, lireAdresse, fenetre, envoiPossible, avertissements,
  grouperParJour, heureBangkok, jourBangkok, etatMedia, LIBELLES_MEDIA, libelleType, ORIGINES, erreurEnvoi, envoiIncertain, codeEnvoi, aConfirmerEnvoi, ficheAMettreAJour, LECTURE_IMPOSSIBLE, propositionCourante,
  propositionAJour, entrepriseProposee, reponsesDe, preparationAuto, raisonSansReponse, erreurPreparer, libelleErreurProposition,
  apercuConversation, attenteClient, LIBELLE_SUPPRIME, morceauxReponse, entreprisePourAssistant, nomSaisi, patchNom, NOM_MAX, aTraiter, adresseDansBoite, rangeeFiltres,
} from "../whatsapp-calc.mjs";
import { envoiAVerifier, envoiEnDoute, envoiConfirme, statutEnvoi, prochainChangement } from "../whatsapp-fiabilite-calc.mjs";
import { TYPES_CONTACT, typeContact, patchType, toastType } from "../apporteurs-calc.mjs";
import { blocApporteurWhatsApp } from "./apporteurs.mjs";
import { noteTypeDeduit } from "./whatsapp-type.mjs";
// Assistant et WhatsApp reliés (PR B, 21.11.2026) : « Demander à l'assistant », vue « À faire », aller au message.
import { demandePermise, conversationLiee, messageCible, SURBRILLANCE_MS, CLE_RETOUR_ENTITE } from "../whatsapp-relie-calc.mjs";
import { aFaireDeLaBoite, listeAFaire } from "./whatsapp-a-faire.mjs";
// Messages manquants (migration 100) : ligne « non transmis » et repère discret, sans IA ni notification.
import { suivreFil, decisionArrivee, ratioMedia, cacheLiens, empreinteMessage } from "../fil-defilement.mjs";
import { ouvrirVisionneuse } from "../visionneuse.mjs";
import { estNonTransmis, repereManque, conversationManque, TEXTE_NON_TRANSMIS, LIBELLE_MANQUE, LIBELLE_NOUVEAU_NUMERO, ancienneConversation } from "../whatsapp-calc.mjs";
// Filtre « Prêt à réserver » (migration 85), à part dans whatsapp-pret.mjs.
import { clientCommun } from "../whatsapp-pret-calc.mjs";
import { FILTRE_PRET, filtrePretDisponible, filtrerPretes, nombrePretes, resumeLignePret, cartePret, videPret } from "./whatsapp-pret.mjs";
// Étapes des conversations de clients (migration 105), à part dans whatsapp-etapes.mjs.
import { etapesDisponibles, conversationClient, filtresEtapes, estFiltreEtape, filtrerParEtape, dansEntreprise, aTrierNonClient, pastillesEtapes, blocEtapes, basculerIA, etapesDe } from "./whatsapp-etapes.mjs";
import { boutonProposerExcursion } from "./proposer-excursion.mjs";
// Écran fluide (29.11.2026) : mise à jour sur place au lieu d'un redessin complet, fils gardés en mémoire, bulle « envoi en cours ».
import { fusionnerMessages, bulleLocale, estLocal, cacheFils, surPlacePossible, fenetreMessages, FENETRE_MESSAGES, nouvelEnvoiId, curseurDe, entrantsArrives } from "../whatsapp-direct-calc.mjs";
// Champ de saisie (vague 2, WA-01 et WA-02).
import { synchroBrouillons } from "./whatsapp-brouillons.mjs";
import { explication } from "./whatsapp-explication.mjs";
import { declencheur, reponsesProposees, languesDisponibles, inserer, variablesRestantes } from "../whatsapp-reponses-calc.mjs";
import { langueClient, remplirGabarit } from "../operations-calc.mjs";
import { requete, conversationCorrespond, morceaux, extrait, resultatsMessages, occurrences, positionSuivante } from "../whatsapp-recherche-calc.mjs";
import { ACCEPTE, natureFichier, doitReduire, dimensionsReduites, legendeTropLongue, tailleLisible, premierFichier, ERREURS_PIECE, IMAGE_MAX_OCTETS } from "../whatsapp-piece-calc.mjs";
import { etatFenetre, toucheEnvoie, hauteurChamp, brouillonsLibres, modeSaisie, ignorerDemandeConfirmation, ANNULER_IGNORER_MS } from "../whatsapp-saisie-calc.mjs";
import { transposer, copierAttributs } from "./whatsapp-sur-place.mjs";
import { estTaxi } from "../taxi-calc.mjs";

let filtre = null;
// Après un geste (ranger, ignorer, envoyer, changer de filtre) ou une minuterie : l'écran se met à jour sur place s'il montre toujours la même
// conversation, sinon il se refait (navigation).
// Le redessin complet seulement si l'écran WhatsApp est toujours à l'adresse : un geste qui finit après une navigation ne redessine pas
// l'écran suivant (une saisie en cours y serait perdue).
const redessinerSiWhatsApp = () => /^#\/whatsapp/.test(location.hash) && window.dispatchEvent(new HashChangeEvent("hashchange"));
const rafraichir = (plan = {}) => {
  void actualiserWhatsApp(plan).then((fait) => fait || redessinerSiWhatsApp());
};
// Ce qui doit survivre à un redessin de l'écran (synchronisation, Realtime), par identifiant de proposition :
//   brouillons : le texte modifié par Nani, remis dans la zone au rendu suivant ;
//   envoisIncertains : un envoi au résultat inconnu (délai dépassé, coupure), le bouton Envoyer ne se rallume pas ;
//   aRetirer : ce que whatsapp-envoi a trouvé dans le texte (contenu_interne), lu par bloquantsReponse (montants, empreintes, noms).
const brouillons = new Map();
// Texte parti depuis cet écran, par proposition (envoiConfirme) : le brouillon, lui, est effacé dès que la proposition n'est plus à faire.
const textesEnvoyes = new Map();
const envoisIncertains = new Set();
const aRetirer = new Map();

// Les entreprises du numéro où la personne est administratrice : celles proposées par le sélecteur d'entreprise.
export function entitesWhatsApp() {
  if (!etat.brut) return [];
  return entitesAccessibles().filter((e) => lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: e, superAdmin: estSuperAdmin(), permissions: permissionsDe(e.id), voitTout: voitToutDans(e.id) }));
}
const entite = (id) => (etat.brut.entites || []).find((e) => e.id === id) || null;
const marqueDe = (id) => marqueEntite(entite(id));
const clientDe = (c) => (c && c.client_id ? (etat.brut.clients || []).find((x) => x.id === c.client_id) || null : null);
// Migration 63 : la boîte est commune en lecture. Agir sur une conversation (ranger, relier, marquer lue, traiter, envoyer, préparer) demande
// d'administrer son entreprise ; sinon l'écran la montre en lecture seule. `lectureSeule` vaut pour la conversation en cours de dessin.
// Lot D : écrire demande « whatsapp.repondre » dans l'entreprise de la conversation (whatsapp_ecrit en base).
export function entitesRepondre() {
  if (!etat.brut) return [];
  return entitesAccessibles().filter((e) => lecteurWhatsApp({ droitsEnBase: droitsWhatsAppEnBase(), entite: e, superAdmin: estSuperAdmin(), permissions: permissionsDe(e.id), voitTout: voitToutDans(e.id), droit: "whatsapp.repondre" }));
}
const peutEcrire = (c) => ecritConversation(c, entitesRepondre().map((e) => e.id));
let lectureSeule = false;
const nomEntrepriseConv = (c) => (entite(c.entite_id) || {}).nom || tr("l'autre entreprise");
const dossierDe = (c) => (c && c.dossier_id ? (etat.brut.dossiers || []).find((x) => x.id === c.dossier_id) || null : null);

// ---- Liste ----------------------------------------------------------------------------------------------------------------------
// Comme dans WhatsApp (lot 2, design n° 2) : le nom et l'heure, puis le début du dernier message. À droite, depuis combien de temps le client
// attend (en couleur au-delà de 30 min), l'icône d'une réponse prête et les non-lus. Sans aperçu en base (migration 65 pas encore passée),
// l'état d'avant.
// Ce qu'une ligne montre, en une chaîne (29.11.2026) : une ligne dont rien n'a changé n'est pas refaite lors d'une mise à jour sur place (300
// lignes reconstruites puis comparées coûtaient 25 ms par message reçu). Tout ce que la ligne affiche y entre, heures relatives comprises.
// Filtre « Prêt à réserver » : la ligne lit aussi les dossiers, elle est toujours refaite.
let repriseLignes = null;
// R371-04 : les pastilles d'étape (dossiers, réservations, vouchers : hors de la conversation) et le nom de la personne attribuée (équipe lue à
// part) y entrent aussi, sinon une réservation confirmée laissait « Prix envoyé » et une attribution lue avant l'équipe « une personne ».
function cleLigne(c, prop, ouverte) {
  if (filtre === FILTRE_PRET.valeur || filtre === "etape:pret") return null;
  const e = c.entite_id ? entite(c.entite_id) : null;
  const att = attenteClient(c, prop);
  const etapes = etapesDisponibles() && conversationClient(c) ? etapesDe(c) : null;
  const assigne = attributionActive() && c.assigne_a ? [nomEquipier(c.assigne_a), c.assigne_a === moiId()] : null;
  return JSON.stringify([langueActive(), ouverte, c, prop || null, e ? [e.nom, marqueEntite(e)] : null, nomConversation(c, clientDe(c)), c.dernier_message_le ? quand(c.dernier_message_le, { langue: langueActive() }) : "", att ? [att.texte, att.urgent] : null, etapesDisponibles(), etapes, assigne]);
}
function ligneConversation(c, prop, ouverte) {
  const cle = cleLigne(c, prop, ouverte);
  const vivante = repriseLignes && cle !== null ? repriseLignes.get(c.id) : null;
  if (vivante && vivante.cle === cle) {
    const tenant = h("li", { "data-conv": c.id, hidden: true });
    tenant.vivant = vivante;
    return tenant;
  }
  const li = ligneNeuve(c, prop, ouverte);
  li.cle = cle;
  return li;
}
function ligneNeuve(c, prop, ouverte) {
  const e = c.entite_id ? entite(c.entite_id) : null;
  const et = etatConversation(c, prop);
  const nonLus = Number(c.non_lus) || 0;
  const marqueeNonLue = !nonLus && !!c.non_lu_manuel;
  const ap = apercuConversation(c);
  const att = attenteClient(c, prop);
  const texte = ap.texte || (ap.type === "supprime" ? tr(LIBELLE_SUPPRIME) : ap.type ? tr(libelleType(ap.type)) : "");
  const apercu = texte
    ? h("span", { class: `wa-conv-apercu${!ap.texte && ap.type === "supprime" ? " supprime" : ""}` }, ap.deNani ? h("span", { class: "wa-conv-vous" }, tr("Vous : ")) : null, texte)
    : h("span", { class: `wa-conv-etat ${et.cle}` }, et.libelle ? tr(et.libelle) : "");
  return h(
    "li",
    { "data-conv": c.id },
    h(
      "a",
      // La ligne touchée se marque tout de suite, avant que la conversation arrive (lot 2, design n° 13).
      { href: adresseDansBoite(c), class: `wa-conv${nonLue(c) ? " non-lue" : ""}${estEpinglee(c) ? " epinglee" : ""}`, "aria-current": ouverte ? "page" : null, onclick: (e) => marquerTouchee(e.currentTarget) },
      h(
        "span",
        { class: "wa-conv-ligne" },
        h("span", { class: "wa-conv-nom" }, estEpinglee(c) ? h("span", { class: "wa-conv-epingle", title: tr("Épinglée"), "aria-label": tr("Épinglée") }, icone("epingle", 14)) : null, h("strong", null, nomConversation(c, clientDe(c))), etapesDisponibles() && conversationClient(c) ? pastillesEtapes(c) : e ? (etiquetteEntreprise(e.id) ? h("span", { class: `wa-marque ${marqueEntite(e) || ""}` }, etiquetteEntreprise(e.id)) : null) : h("span", { class: "wa-marque a-trier" }, tr("À trier"))),
        c.dernier_message_le ? h("time", { datetime: c.dernier_message_le }, quand(c.dernier_message_le, { langue: langueActive() })) : null
      ),
      h(
        "span",
        { class: "wa-conv-ligne" },
        apercu,
        h(
          "span",
          { class: "wa-conv-droite" },
          et.cle === "prete" ? h("span", { class: "wa-conv-prete", title: tr("Réponse prête"), "aria-label": tr("Réponse prête") }, icone("copier", 16)) : null,
          att ? h("span", { class: `wa-attente${att.urgent ? " urgente" : ""}`, title: tr("Le client attend depuis {duree}", { duree: att.texte }), "aria-label": tr("Le client attend depuis {duree}", { duree: att.texte }) }, icone("horloge", 14), att.texte) : null,
          nonLus ? h("span", { class: "agent-pastille", "aria-label": tr("{n} non lus", { n: nonLus }) }, nonLus) : null,
          marqueeNonLue ? h("span", { class: "agent-pastille wa-non-lue-manuel", "aria-label": tr("Marquée non lue"), title: tr("Marquée non lue") }) : null,
          attributionActive() && c.assigne_a ? h("span", { class: `wa-assigne${c.assigne_a === moiId() ? " moi" : ""}`, title: tr("Attribuée à {nom}", { nom: nomEquipier(c.assigne_a) || tr("une personne") }), "aria-label": tr("Attribuée à {nom}", { nom: nomEquipier(c.assigne_a) || tr("une personne") }) }, initiales(nomEquipier(c.assigne_a))) : null
        )
      ),
      // Repère discret (migration 100) : effacé au prochain message du client.
      conversationManque(c) ? h("span", { class: "wa-conv-manque" }, tr(LIBELLE_MANQUE)) : null,
      c.meme_client_que ? h("span", { class: "wa-conv-manque" }, tr(LIBELLE_NOUVEAU_NUMERO)) : null,
      filtre === FILTRE_PRET.valeur || filtre === "etape:pret" ? resumeLignePret(c) : null
    )
  );
}

function marquerTouchee(lien) {
  for (const a of document.querySelectorAll(".wa-conv[aria-current]")) a.removeAttribute("aria-current");
  lien.setAttribute("aria-current", "page");
  lien.classList.add("en-ouverture");
}

// ---- Conversation : en-tête ----------------------------------------------------------------------------------------------------
// Secret | VIP Taxi Lanta en un tap. « Proposé par l'agent » quand l'agent l'a rangée ; pour une conversation à trier, l'entreprise
// que l'agent propose est marquée.
function selecteurEntreprise(c, prop) {
  const lecture = lectureSeule ? h("p", { class: "wa-lecture-seule", role: "status" }, icone("alerte", 16), tr("Lecture seule : conversation de {entreprise}", { entreprise: nomEntrepriseConv(c) })) : null;
  // Un client appartient à Secret et à Taxi (migration 105) : ses étapes à la place du choix de l'entreprise, qui se décide par dossier.
  if (etapesDisponibles() && conversationClient(c)) return [lecture, blocEtapes(c, { lectureSeule, rafraichir })];
  if (lectureSeule) return lecture;
  const choix = entitesWhatsApp();
  // L'agent ne range plus la conversation : il propose une entreprise et prépare la réponse avec ses données (migration 59).
  const proposee = !c.entite_id ? entrepriseProposee(prop, choix) : null;
  const ranger = async (e) => {
    if (e.id === c.entite_id) return;
    // La base remplace les propositions ouvertes préparées pour une autre entreprise : une réponse modifiée serait perdue.
    if (prop && prop.statut === "a_faire" && brouillons.has(prop.id) && prop.entite_id !== e.id && !(await confirmer(tr("Vous avez modifié la réponse préparée. La ranger dans {nom} la remplace et vos changements seront perdus. Continuer ?", { nom: e.nom }), tr("Ranger dans {nom}", { nom: e.nom }), true))) return;
    try {
      const r = await modifier("whatsapp_conversations", c.id, { entite_id: e.id });
      // Comme la base : les propositions ouvertes préparées pour une autre entreprise sont remplacées. On le montre sans attendre la relecture.
      for (const x of etat.brut.whatsapp_propositions || []) if (x.conversation_id === c.id && ["a_faire", "en_cours"].includes(x.statut) && x.entite_id !== e.id) (x.statut = "remplacee"), brouillons.delete(x.id);
      toast(tr("Conversation rangée dans {nom}.", { nom: e.nom }));
      naviguer(adresseDansBoite(r));
    } catch (err) {
      toast(err.message, true);
    }
  };
  return h(
    "div",
    { class: "wa-entreprise", "data-pas-saisie": "" },
    h("div", { class: "wa-segments", role: "group", "aria-label": tr("Entreprise de la conversation") }, choix.map((e) => h("button", { type: "button", class: `wa-segment${proposee && proposee.id === e.id ? " propose" : ""}`, "aria-pressed": e.id === c.entite_id ? "true" : "false", onclick: () => ranger(e) }, e.nom))),
    c.entite_id && c.entite_source === "agent" ? h("span", { class: "wa-note" }, tr("proposé par l'assistant")) : null,
    proposee ? h("span", { class: "wa-note propose" }, tr("Suggéré : {nom}", { nom: proposee.nom })) : null,
    // Avec les contacts typés (migration 68), « Personnel » est une des puces du type : la pastille est alors masquée par la feuille de style.
    reponsesDe(c) === "jamais" ? h("span", { class: "wa-jamais" }, tr("Contact personnel")) : null
  );
}

// Type du contact (migration 68), d'un tap : client, apporteur, partenaire ou personnel (migration 110 : plus de chauffeur ni d'hôtel, nos
// chauffeurs sont des partenaires). Depuis la migration 69, le type ne coupe plus l'IA : partenaire et apporteur se lisent comme un client. Seul « Personnel » ferme (rien envoyé à l'IA) et
// vide le type ; quitter « Personnel » pour un type rouvre (patchType). Le réglage des réponses reste dans le menu « … ». La fonction
// « whatsapp » ne change jamais un type posé ici. Une conversation typée « apporteur » propose de créer ou de relier sa fiche apporteur.
function selecteurType(c) {
  if (etat.brut.whatsapp_contacts_disponible !== true) return null;
  const actuel = typeContact(c);
  const libelle = (k) => tr((TYPES_CONTACT.find(([x]) => x === k) || [, ""])[1]);
  if (lectureSeule) return actuel ? h("p", { class: "wa-note" }, tr("Contact : {type}", { type: libelle(actuel) })) : null;
  const choisir = async (t) => {
    if (t === actuel) return;
    try {
      await modifier("whatsapp_conversations", c.id, patchType(t, c));
      // Le toast dit si l'IA lit ce contact désormais : oui pour tout type, sauf « Personnel » ou un contact réglé « rien envoyé à l'IA ».
      toast(tr(toastType(t, c)));
      rafraichir();
    } catch (err) {
      toast(err.message, true);
    }
  };
  return h(
    "div",
    { class: "wa-contact", "data-pas-saisie": "" },
    h("div", { class: "wa-contacts", role: "group", "aria-label": tr("Type de contact") }, TYPES_CONTACT.map(([k, l]) => h("button", { type: "button", class: "wa-contact-puce", "aria-pressed": k === actuel ? "true" : "false", onclick: () => choisir(k) }, tr(l)))),
    // Migration 110 : partenaire déduit (« Confirmer ») ou probable, avec sa raison.
    noteTypeDeduit(c, { ecrit: !lectureSeule, apres: () => rafraichir() }),
    actuel === "apporteur" ? blocApporteurWhatsApp(c, { ecrit: !lectureSeule, apres: () => rafraichir() }) : null
  );
}

// Réponses préparées pour ce contact (migration 60) : sur demande ou automatiques (selon Réglages), ou jamais (Contact personnel : ami,
// famille). Rangé dans le menu « … » de l'en-tête (lot 2, design n° 7) : il ne sert que pour quelques contacts. Seule Nani le change.
async function basculerReponses(c) {
  const valeur = reponsesDe(c) === "jamais" ? "auto" : "jamais";
  const suggeree = !c.entite_id && c.tri ? entitesWhatsApp().find((e) => marqueEntite(e) === c.tri.entreprise) : null;
  const auto = !!(c.entite_id || suggeree) && preparationAuto(reglagesDe(c.entite_id || suggeree.id));
  try {
    await modifier("whatsapp_conversations", c.id, { reponses: valeur });
    toast(valeur === "jamais" ? tr("Contact personnel : plus rien n'est envoyé à l'IA.") : auto ? tr("Réponses préparées automatiques pour ce contact.") : tr("Réponses sur demande pour ce contact."));
    rafraichir();
  } catch (err) {
    toast(err.message, true);
  }
}

// Le menu « … » de l'en-tête : ce qui sert rarement (relier un autre client, réglage du contact), hors de la vue.
// D8 : à partir de 900 px (souris), le menu « … » s'ouvre sous son bouton, ancré ; sur téléphone et tablette tactile, en feuille comme avant.
// Menu ancré : Échap ou un clic ailleurs le ferme et rend le focus au bouton ; flèches haut et bas d'une entrée à l'autre.
const menuAncrePossible = () => typeof matchMedia === "function" && matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)").matches;
function menuAncre(bouton, titre, contenu) {
  const entrees = [...contenu.querySelectorAll("button, a")];
  for (const e of entrees) e.setAttribute("role", "menuitem");
  const boite = h("div", { class: "wa-menu-ancre", role: "menu", "aria-label": titre }, ...entrees);
  const r = bouton.getBoundingClientRect();
  boite.style.top = `${Math.round(r.bottom + 6)}px`;
  boite.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
  bouton.setAttribute("aria-expanded", "true");
  const fermer = (rendreFocus = true) => {
    if (!boite.isConnected) return;
    boite.remove();
    bouton.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", dehors, true);
    document.removeEventListener("keydown", touche, true);
    if (rendreFocus && bouton.isConnected) bouton.focus({ preventScroll: true });
  };
  const dehors = (e) => !boite.contains(e.target) && e.target !== bouton && !bouton.contains(e.target) && fermer(false);
  const touche = (e) => {
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), fermer());
    if (e.key === "Tab") return void fermer(false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const i = entrees.indexOf(document.activeElement);
      const j = (i + (e.key === "ArrowDown" ? 1 : entrees.length - 1)) % entrees.length;
      entrees[j < 0 ? 0 : j].focus();
    }
  };
  document.body.append(boite);
  // Gardé dans la fenêtre : un menu trop bas remonte au-dessus du bouton.
  const haut = boite.getBoundingClientRect();
  if (haut.bottom > window.innerHeight - 8) boite.style.top = `${Math.max(8, Math.round(r.top - haut.height - 6))}px`;
  document.addEventListener("pointerdown", dehors, true);
  document.addEventListener("keydown", touche, true);
  if (entrees[0]) entrees[0].focus({ preventScroll: true });
  return () => fermer();
}

// ---- Attribution (lot D, migration 148) ---------------------------------------------------------------------------------------------------
// Une étiquette, pas une cloison : qui lit la boîte voit tout ; « Les miennes » et « Non attribuées » filtrent, les initiales disent qui s'en
// occupe, « Me l'attribuer » en un geste. Rien de tout cela pour une organisation d'une seule personne (équipe de moins de deux).
let equipeWhatsApp = null;
let equipeEnCours = false;
async function chargerEquipe() {
  if (equipeEnCours || !etat.store.whatsappEquipe) return;
  equipeEnCours = true;
  try {
    const l = await etat.store.whatsappEquipe();
    const avant = JSON.stringify(equipeWhatsApp);
    equipeWhatsApp = l || [];
    if (JSON.stringify(equipeWhatsApp) !== avant) rafraichir();
  } catch (err) {
    console.warn(err);
  } finally {
    equipeEnCours = false;
  }
}
const attributionActive = () => etat.brut.whatsapp_attribution_disponible === true && !!etat.store.whatsappAttribuer && Array.isArray(equipeWhatsApp) && equipeWhatsApp.length > 1;
const nomEquipier = (id) => ((equipeWhatsApp || []).find((p) => p.user_id === id) || {}).nom || "";
const initiales = (nom) => String(nom || "?").split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("") || "?";
const moiId = () => (etat.session ? etat.session.id : null);
async function attribuer(c, userId) {
  const avant = { assigne_a: c.assigne_a || null, assigne_le: c.assigne_le || null };
  Object.assign(c, { assigne_a: userId || null, assigne_le: userId ? new Date().toISOString() : null });
  rafraichir();
  try {
    await etat.store.whatsappAttribuer(c.id, userId || null);
    toast(!userId ? tr("Attribution retirée.") : userId === moiId() ? tr("Conversation attribuée à vous.") : tr("Conversation attribuée à {nom}.", { nom: nomEquipier(userId) }));
  } catch (err) {
    Object.assign(c, avant);
    rafraichir();
    toast(err.message === "droit_manquant" ? tr("Votre rôle ne permet pas d'attribuer cette conversation.") : err.message === "personne_sans_acces" ? tr("Cette personne ne lit pas WhatsApp.") : err.message, true);
  }
}
function choisirEquipier(c) {
  let fermer;
  const liste = h(
    "div",
    { class: "agent-menu" },
    ...(equipeWhatsApp || []).map((p) =>
      h("button", { class: `secondaire${p.user_id === c.assigne_a ? " actif" : ""}`, type: "button", "aria-pressed": String(p.user_id === c.assigne_a), onclick: () => (fermer(), attribuer(c, p.user_id)) }, h("span", { class: "wa-assigne", "aria-hidden": "true" }, initiales(p.nom)), p.user_id === moiId() ? tr("{nom} (vous)", { nom: p.nom }) : p.nom)
    )
  );
  fermer = modal(tr("Attribuer à"), liste, { feuille: true, protege: false });
}

// ---- Épingler, archiver, marquer non lue (lot C, point 3, migration 138) ------------------------------------------------------------------
const rangementDisponible = () => etat.brut.whatsapp_rangement_disponible === true && !!etat.store.whatsappMarquer;
const rangeable = (c) => rangementDisponible() && !lectureSeule && peutEcrire(c);
// Tout de suite à l'écran, puis la base ; un refus remet l'état d'avant. « Non lue » et « Archiver » ramènent à la liste (la conversation
// ouverte serait aussitôt relue, ou sortirait de la liste affichée).
async function marquerConversation(c, quoi, oui) {
  const cles = { epingler: "epinglee_le", archiver: "archivee_le", non_lu: "non_lu_manuel" };
  const k = cles[quoi];
  const avant = c[k];
  c[k] = quoi === "non_lu" ? !!oui : oui ? avant || new Date().toISOString() : null;
  if (quoi === "non_lu" && oui) abandonnerLecture.add(c.id);
  const quitter = (quoi === "non_lu" || quoi === "archiver") && oui && lireAdresse(location.hash).conversation === c.id;
  if (quitter) location.hash = "#/whatsapp";
  else rafraichir();
  try {
    const r = await etat.store.whatsappMarquer(c.id, quoi, oui);
    if (r) Object.assign(c, { epinglee_le: r.epinglee_le ?? c.epinglee_le, archivee_le: r.archivee_le ?? c.archivee_le, non_lu_manuel: r.non_lu_manuel ?? c.non_lu_manuel, non_lus: r.non_lus ?? c.non_lus });
    toast(quoi === "archiver" ? (oui ? tr("Conversation archivée. Un nouveau message la ressortira.") : tr("Conversation sortie des archives.")) : quoi === "non_lu" ? tr("Marquée non lue pour toute l'équipe.") : oui ? tr("Épinglée en haut de la liste.") : tr("Désépinglée."));
  } catch (err) {
    c[k] = avant;
    toast(err.message === "droit_manquant" ? tr("Votre rôle ne permet pas de ranger cette conversation.") : err.message, true);
  } finally {
    abandonnerLecture.delete(c.id);
    rafraichir();
  }
}
// Une conversation marquée non lue à l'instant ne se remarque pas lue par la relecture qui suit.
const abandonnerLecture = new Set();

function menuConversation(c, bouton = null) {
  const ici = c.entite_id && c.entite_id === etat.entiteId;
  const client = clientDe(c);
  let fermer;
  const item = (libelle, faire, classe = "secondaire") => h("button", { class: classe, type: "button", onclick: () => (fermer(), faire()) }, libelle);
  const wa = lienWhatsApp(c.telephone);
  const ouvrir = (titre, contenu, opts) => (bouton && menuAncrePossible() ? menuAncre(bouton, titre, contenu) : modal(titre, contenu, opts));
  fermer = ouvrir(
    nomConversation(c, client),
    h(
      "div",
      { class: "agent-menu" },
      ici && !lectureSeule ? item(client ? tr("Changer le client relié") : tr("Relier un client"), () => ouvrirRelier(c)) : null,
      client ? item(tr("Ouvrir la fiche du client"), () => naviguer(`#/client/${client.id}`)) : null,
      etat.brut.whatsapp_tri_disponible !== false && !lectureSeule ? item(reponsesDe(c) === "jamais" ? tr("Ce n'est plus un contact personnel") : tr("Marquer comme contact personnel (rien envoyé à l'IA)"), () => basculerReponses(c)) : null,
      // IA coupée pour cette conversation (migration 105), sans la classer en Contact personnel.
      etapesDisponibles() && !lectureSeule && reponsesDe(c) !== "jamais" ? item(c.ia_coupee ? tr("Rallumer l'IA pour cette conversation") : tr("Couper l'IA pour cette conversation"), () => basculerIA(c, rafraichir)) : null,
      // Lot D : attribution (étiquette), en un geste pour soi.
      attributionActive() && rangeable(c) && c.assigne_a !== moiId() ? item(tr("Me l'attribuer"), () => attribuer(c, moiId())) : null,
      attributionActive() && rangeable(c) ? item(tr("Attribuer à…"), () => choisirEquipier(c)) : null,
      attributionActive() && rangeable(c) && c.assigne_a ? item(tr("Retirer l'attribution"), () => attribuer(c, null)) : null,
      // Lot C, point 4 : une note pour l'équipe, jamais envoyée.
      notesPossibles(c) ? item(tr("Ajouter une note interne"), () => ecrireNote(c)) : null,
      // Lot C, point 3 (migration 138) : pour toute l'équipe, en direct chez les autres.
      rangeable(c) ? item(tr("Marquer comme non lue"), () => marquerConversation(c, "non_lu", true)) : null,
      rangeable(c) ? item(estEpinglee(c) ? tr("Désépingler") : tr("Épingler en haut de la liste"), () => marquerConversation(c, "epingler", !estEpinglee(c))) : null,
      rangeable(c) ? item(estArchivee(c) ? tr("Sortir des archives") : tr("Archiver"), () => marquerConversation(c, "archiver", !estArchivee(c))) : null,
      etat.moi && etat.moi.super_admin ? item(tr("Effacer cette personne…"), async () => (await import("./donnees-conservation.mjs")).ouvrirEffacement({ conversation: c })) : null,
      wa ? h("a", { class: "bouton secondaire", href: wa, target: "_blank", rel: "noopener", onclick: () => fermer() }, icone("whatsapp", 18), tr("Ouvrir dans WhatsApp")) : null
    ),
    { feuille: true, protege: false }
  );
}

function ouvrirRelier(c) {
  // Seulement les fiches de l'entreprise de la conversation : ni une fiche partagée (ZTP) ni une autre entreprise, que la base retirerait.
  const sel = selecteurClient({ id: "wa-client", libelle: tr("Client"), valeur: c.client_id || "", surChangement: () => majDossiers(), filtre: (x) => x.entite_id === c.entite_id });
  const dossiers = h("select", { id: "wa-dossier" });
  const majDossiers = () => {
    const liste = (etat.db.dossiers || []).filter((d) => d.client_id === sel.valeur && d.entite_id === c.entite_id && !d.annule).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    dossiers.replaceChildren(h("option", { value: "" }, tr("Aucun dossier")), ...liste.map((d) => h("option", { value: d.id }, d.ref)));
    dossiers.value = liste.some((d) => d.id === c.dossier_id) ? c.dossier_id : liste[0] ? liste[0].id : "";
  };
  majDossiers();
  let fermer;
  const enregistrer = async () => {
    const choisi = sel.valeur || null;
    try {
      const r = await modifier("whatsapp_conversations", c.id, { client_id: choisi, dossier_id: (choisi && dossiers.value) || null });
      fermer();
      // La base retire un client d'une autre entreprise : on le dit au lieu d'annoncer un client relié.
      if (((r && r.client_id) || null) !== choisi) toast(tr("Ce client n'a pas pu être relié, sa fiche n'est pas dans {nom}.", { nom: (entite(c.entite_id) || {}).nom || "" }), true);
      else toast(choisi ? tr("Client relié.") : tr("Client retiré."));
      rafraichir();
    } catch (err) {
      toast(err.message, true);
    }
  };
  fermer = modal(
    tr("Relier un client"),
    h("div", { class: "modal-corps" }, h("p", { class: "aide" }, tr("Choisissez la fiche de {nom} du client qui écrit depuis {numero}.", { nom: (entite(c.entite_id) || {}).nom || "", numero: numeroAffiche(c.telephone) })), sel.noeud, champ(tr("Dossier"), dossiers), h("div", { class: "barre-modal" }, h("button", { class: "principal", type: "button", onclick: enregistrer }, tr("Enregistrer")))),
    { protege: false }
  );
}

// ---- Nom du contact (migration 70) -------------------------------------------------------------------------------------------------
// Telnyx n'envoie aucun nom : Nani l'écrit ici. Un tap sur le nom (ou le crayon) le change en champ, Entrée ou OK enregistre, Échap ou la
// croix annule. Vider le champ efface le nom saisi. Mêmes droits que pour ranger la conversation : en lecture seule, ni bouton ni crayon.
// La base nettoie le nom (60 caractères) et le protège de la fonction « whatsapp » (nom_source = 'manuel').
const nomModifiable = () => !lectureSeule && etat.brut.whatsapp_nom_disponible === true;
function titreNom(c) {
  const nom = nomConversation(c, clientDe(c));
  if (!nomModifiable()) return h("h2", null, nom);
  return h(
    "h2",
    null,
    h("button", { type: "button", class: "wa-nom-bouton", "aria-label": tr("Changer le nom de {nom}", { nom }), onclick: (e) => editerNom(c, e.currentTarget.closest(".wa-fil-titre")) }, h("span", { class: "wa-nom-texte" }, nom), icone("crayon", 16))
  );
}
// Un nom de source « whatsapp » est celui que le contact a écrit (tri de la fonction, 21.11.2026) : une mention discrète le dit.
function sousTitreNom(c) {
  const client = clientDe(c);
  const ecrit = !!c.nom && c.nom_source === "whatsapp";
  if (!client) return ecrit ? h("span", { class: "wa-nom-source" }, tr("écrit par le contact")) : null;
  if (nomSaisi(c)) return h("span", null, tr("fiche « {nom} »", { nom: nomClient(client) }));
  return c.nom ? h("span", { class: ecrit ? "wa-nom-source" : null }, ecrit ? tr("« {nom} » écrit par le contact", { nom: c.nom }) : tr("profil « {nom} »", { nom: c.nom })) : null;
}
function editerNom(c, zone) {
  if (!zone) return;
  const avant = [...zone.childNodes];
  const champNom = h("input", { id: "wa-nom", type: "text", value: nomSaisi(c), maxlength: NOM_MAX, placeholder: tr("Nom du contact"), "aria-label": tr("Nom du contact"), autocomplete: "off", autocapitalize: "words", enterkeyhint: "done", spellcheck: "false" });
  let fini = false;
  const annuler = () => {
    if (fini) return;
    fini = true;
    zone.replaceChildren(...avant);
    const b = zone.querySelector(".wa-nom-bouton");
    if (b) b.focus();
  };
  const enregistrer = async (e) => {
    e.preventDefault();
    if (fini) return;
    const patch = patchNom(c, champNom.value);
    if (!patch) return annuler();
    fini = true;
    ok.disabled = true;
    try {
      await modifier("whatsapp_conversations", c.id, patch);
      toast(patch.nom ? tr("Nom enregistré.") : tr("Nom effacé."));
      rafraichir();
    } catch (err) {
      fini = false;
      ok.disabled = false;
      toast(err.message, true);
    }
  };
  const ok = h("button", { class: "principal petit", type: "submit" }, tr("OK"));
  champNom.addEventListener("keydown", (e) => {
    if (e.key === "Escape") (e.preventDefault(), annuler());
  });
  zone.replaceChildren(
    h(
      "form",
      { class: "wa-nom-form", onsubmit: enregistrer, "data-pas-saisie": "" },
      champNom,
      ok,
      h("button", { class: "bouton-icone secondaire petit", type: "button", "aria-label": tr("Annuler"), onclick: annuler }, icone("fermer", 18))
    )
  );
  champNom.focus();
  champNom.select();
}

function enTete(c, prop) {
  // En-tête de 64 px (WA-03 et D1, vague 2) : nom, numéro ou état du temps réel, l'Assistant, « Fiche » et « … ». Les réglages du contact
  // (entreprise, type), les faits et le résumé sont dans le panneau « Fiche » : colonne de droite à partir de 1280 px, tiroir en dessous.
  return [
    h(
      "header",
      { class: "wa-fil-tete" },
      h("a", { class: "bouton-icone lien wa-retour", href: "#/whatsapp", "aria-label": tr("Retour aux conversations") }, icone("retour", 22)),
      h(
        "div",
        { class: "wa-fil-titre" },
        titreNom(c),
        // Téléphone : la liste (et sa pastille « Mise à jour toutes les 5 s ») est cachée pendant une conversation ; la pastille prend ici la place
        // du numéro, comme « connexion… » dans WhatsApp. Suivie par app.mjs comme l'autre (majRepli met à jour toutes les « .wa-direct »).
        h("span", { class: "wa-direct wa-direct-fil", role: "status", title: tr("Le temps réel est coupé : l'écran se met à jour toutes les 5 secondes en attendant qu'il revienne."), hidden: !directCoupe(etat.store.etatDirect ? etat.store.etatDirect().whatsapp : "abonne") }, tr("Mise à jour toutes les 5 s")),
        h("p", { class: "wa-numero" }, numeroAffiche(c.telephone), sousTitreNom(c), attributionActive() && c.assigne_a ? h("span", { class: "wa-numero-assigne" }, ` · ${c.assigne_a === moiId() ? tr("à vous") : tr("à {nom}", { nom: nomEquipier(c.assigne_a) })}`) : null)
      ),
      // L'Assistant de l'entreprise de la conversation, toujours à portée dans l'en-tête collé (26.11.2026) : la seule porte vers lui (WA-20).
      boutonAssistantTete(c, prop),
      // WA-08 : la loupe ouvre la recherche dans la conversation, sous l'en-tête.
      h("button", { class: "bouton-icone secondaire wa-loupe", type: "button", "aria-label": tr("Rechercher dans la conversation"), title: tr("Rechercher dans la conversation"), "aria-expanded": String(rechercheFil.id === c.id), onclick: () => basculerRechercheFil(c.id) }, icone("recherche", 20)),
      boutonFiche(c),
      h("button", { class: "bouton-icone secondaire wa-menu", type: "button", "aria-label": tr("Options de la conversation"), "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => menuConversation(c, e.currentTarget) }, icone("ellipsis", 20))
    ),
    rechercheFil.id === c.id ? barreRechercheFil() : null,
    ficheConversation(c, prop),
    // Même client depuis un autre numéro (migration 100) : sous l'en-tête, il change la lecture de toute la conversation.
    noteNouveauNumero(c),
  ];
}

// ---- Panneau « Fiche » (WA-03, D1, D6, D11, vague 2) ---------------------------------------------------------------------------------
// Ce qui décrit le contact, à côté des messages au lieu d'au-dessus : entreprise et type, nom écrit par le client, dossier et faits à copier,
// résumé. Ouvert d'office à partir de 1280 px (colonne de 300 px, qu'on peut fermer) ; en dessous, un tiroir (tablette) ou une feuille
// (téléphone) ouvert par « Fiche » et fermé par Échap, le bouton Fermer ou un toucher à côté.
const FICHE_LARGE = "(min-width: 1280px)";
let ficheFermeeLarge = (() => {
  try {
    return localStorage.getItem("gestion-wa-fiche") === "fermee";
  } catch {
    return false;
  }
})();
let ficheOuvertePetit = false;
const ficheLarge = () => typeof matchMedia === "function" && matchMedia(FICHE_LARGE).matches;
function basculerFiche(ouvrir = null) {
  const live = document.querySelector("#principal > .wa .wa-fil");
  if (ficheLarge()) {
    ficheFermeeLarge = ouvrir === null ? !ficheFermeeLarge : !ouvrir;
    try {
      localStorage.setItem("gestion-wa-fiche", ficheFermeeLarge ? "fermee" : "ouverte");
    } catch {
      // préférence gardée pour la visite seulement
    }
  } else ficheOuvertePetit = ouvrir === null ? !ficheOuvertePetit : ouvrir;
  if (!live) return;
  majClassesFiche(live);
  const panneau = live.querySelector(".wa-fiche");
  // Tiroir ou feuille ouverts : le focus y entre ; refermés, il revient sur « Fiche ».
  if (!ficheLarge() && ficheOuvertePetit && panneau) requestAnimationFrame(() => (panneau.querySelector(".wa-fiche-fermer") || panneau).focus());
  else if (!ficheLarge() && !ficheOuvertePetit) {
    const b = live.querySelector(".wa-fiche-bouton");
    if (b) b.focus();
  }
}
function majClassesFiche(fil) {
  fil.classList.toggle("fiche-fermee", ficheFermeeLarge);
  fil.classList.toggle("fiche-ouverte", ficheOuvertePetit);
  const b = fil.querySelector(".wa-fiche-bouton");
  if (b) b.setAttribute("aria-expanded", String(ficheLarge() ? !ficheFermeeLarge : ficheOuvertePetit));
}
function boutonFiche(c) {
  return h("button", { class: "secondaire wa-fiche-bouton", type: "button", "aria-controls": `wa-fiche-${c.id}`, "aria-expanded": String(ficheLarge() ? !ficheFermeeLarge : ficheOuvertePetit), title: tr("Fiche du contact"), onclick: () => basculerFiche() }, icone("panneau", 18), h("span", null, tr("Fiche")));
}
function ficheConversation(c, prop) {
  const contenu = [h("div", { class: "wa-fil-infos" }, selecteurEntreprise(c, prop), selecteurType(c)), bandeauFiche(c), blocFaits(c, prop), blocResume(c)].filter(Boolean);
  return h(
    "aside",
    { class: "wa-fiche", id: `wa-fiche-${c.id}`, "data-cle": "fiche", "aria-label": tr("Fiche du contact"), tabindex: "-1" },
    h("div", { class: "wa-fiche-tete" }, h("h2", null, tr("Fiche")), h("button", { class: "bouton-icone lien wa-fiche-fermer", type: "button", "aria-label": tr("Fermer la fiche"), onclick: () => basculerFiche(false) }, icone("fermer", 20))),
    ...contenu
  );
}

// Même client (même BSUID) qui écrit depuis un autre numéro (migration 100) : le numéro n'est jamais changé seul, Nani voit l'ancienne
// conversation et décide.
function noteNouveauNumero(c) {
  if (!c.meme_client_que) return null;
  const ancienne = ancienneConversation(c, etat.brut.whatsapp_conversations || []);
  return h(
    "p",
    { class: "wa-nouveau-numero", role: "note" },
    icone("alerte", 16),
    tr(LIBELLE_NOUVEAU_NUMERO),
    ancienne ? h("a", { href: adresseDansBoite(ancienne), class: "lien" }, tr("Voir la conversation de l'ancien numéro")) : null
  );
}

// ---- Nom écrit par le client (21.11.2026) -------------------------------------------------------------------------------------------
// La fonction « whatsapp » a noté sur la conversation le nom que le client a écrit ; la fiche reliée n'a pas de nom de famille. L'écran le
// propose, Nani décide : rien n'est écrit sur la fiche sans son clic. « Pas maintenant » le cache jusqu'au rechargement de la page.
const fichesIgnorees = new Set();
function bandeauFiche(c) {
  const client = clientDe(c);
  // Droit de l'entreprise de la fiche (répondre de n'importe où) : la fiche se met à jour sans changer d'entreprise.
  const maj = !lectureSeule && client && permissionsDe(client.entite_id || etat.entiteId).includes("clients.ecrire") && !fichesIgnorees.has(c.id) ? ficheAMettreAJour(c, client) : null;
  if (!maj) return null;
  const oui = h("button", { class: "secondaire petit", type: "button" }, tr("Mettre à jour la fiche"));
  const non = h("button", { class: "lien", type: "button" }, tr("Pas maintenant"));
  oui.addEventListener("click", async () => {
    oui.disabled = non.disabled = true;
    try {
      await modifier("clients", client.id, maj);
      toast(tr("Fiche du client mise à jour."));
      rafraichir();
    } catch (err) {
      oui.disabled = non.disabled = false;
      toast(err.message, true);
    }
  });
  non.addEventListener("click", () => {
    fichesIgnorees.add(c.id);
    rafraichir();
  });
  return h("div", { class: "bandeau-info wa-fiche-nom", role: "status" }, h("p", null, tr("{prenom} a écrit {nom} : mettre à jour la fiche ?", { prenom: client.prenom || maj.prenom, nom: c.nom })), h("div", { class: "wa-prop-suite" }, oui, non));
}

// ---- Faits du client (lot 2, usage n° 2) --------------------------------------------------------------------------------------------
// Le dossier relié (ou le plus proche dans le temps du client), ses dates, l'hôtel, le prochain pickup et son heure, les prix donnés et ce
// qui reste à payer. Chaque fait se copie d'un tap. Données de Gestion seulement : aucun appel à l'IA, jamais de net ni de partenaire.
const faitsReplies = new Set();
const jourCourt = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(localeActive(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
// Le presse-papiers, puis, s'il refuse (navigateur ancien, page sans droit), la copie par une zone de texte sélectionnée.
async function versPressePapiers(texte) {
  try {
    await navigator.clipboard.writeText(texte);
    return;
  } catch {
    const zone = h("textarea", { readonly: "", "aria-hidden": "true", style: "position:fixed;top:0;left:-9999px;opacity:0" });
    zone.value = texte;
    document.body.append(zone);
    zone.select();
    zone.setSelectionRange(0, texte.length);
    const ok = document.execCommand && document.execCommand("copy");
    zone.remove();
    if (!ok) throw new Error("copie");
  }
}
async function copierFait(bouton, texte) {
  try {
    await versPressePapiers(texte);
    ephemere(bouton, 1600);
    bouton.classList.add("copie");
    bouton.setAttribute("aria-label", tr("Copié : {texte}", { texte }));
    const marque = bouton.querySelector(".wa-fait-copier");
    if (marque) marque.replaceChildren(icone("coche", 16));
    setTimeout(() => {
      if (!bouton.isConnected) return;
      bouton.classList.remove("copie");
      bouton.removeAttribute("aria-label");
      if (marque) marque.replaceChildren(icone("copier", 16));
    }, 1600);
  } catch {
    toast(tr("Copie impossible dans ce navigateur."), true);
  }
}
function blocFaits(c, prop) {
  // Les fiches et dossiers des entreprises de la boîte (Secret et Taxi) : une conversation à trier retrouve un client déjà connu par son numéro.
  const ids = new Set(entitesWhatsApp().map((e) => e.id));
  const dansBoite = (x) => !c.entite_id ? ids.has(x.entite_id) : x.entite_id === c.entite_id;
  const client = clientPourFaits(c, (etat.brut.clients || []).filter(dansBoite));
  const dossier = dossierPourFaits({ conv: c, client, dossiers: (etat.brut.dossiers || []).filter(dansBoite), reservations: etat.brut.reservations || [], aujourdhui: aujourdhui() });
  // Le reste à payer d'un dossier de l'autre entreprise aussi (répondre de n'importe où), avec les droits de cette entreprise.
  const r = dossier ? resumeDossierDans(dossier.id) : null;
  // Lot L10 : le métier de l'entreprise du dossier (réglage « fonctionnement »), plus son slug.
  const taxi = !!dossier && estTaxi(reglagesDe(dossier.entite_id));
  const brutes = faitsClient({ dossier, reservations: etat.brut.reservations || [], resume: r, aujourdhui: aujourdhui(), taxi, jour: jourCourt, montant: (n, d) => formatMontant(n, d || undefined), intervalle: (a, b) => tr("{debut} au {fin}", { debut: a, fin: b }) });
  // « Demander à l'assistant » n'est plus ici (WA-20) : le bouton « Assistant » de l'en-tête est la seule porte.
  const actions = actionsDossier(c, prop, dossier);
  // Le reste à payer en premier (WA-10) : c'est le fait qu'on vérifie avant de répondre.
  const lignes = [...brutes.filter((l) => l.cle === "reste"), ...brutes.filter((l) => l.cle !== "reste")];
  if (!dossier && !client && !actions) return null;
  const tete = h(
    "div",
    { class: "wa-faits-tete" },
    dossier
      ? h("a", { class: "wa-lien-fiche", href: `#/dossier/${dossier.id}${dossier.entite_id !== etat.entiteId ? `?entite=${dossier.entite_id}` : ""}` }, icone("dossiers", 16), tr("Dossier {ref}", { ref: dossier.ref }))
      : client
        ? h("span", { class: "wa-sans" }, tr("{nom}, aucun dossier", { nom: nomClient(client) }))
        : h("span", { class: "wa-sans" }, tr("Aucun dossier relié")),
    actions,
    // « Proposer une excursion » (composant à part, views/proposer-excursion.mjs) : séjour de plusieurs jours après un transfert ; jamais en
    // lecture seule.
    dossier && !lectureSeule ? boutonProposerExcursion({ dossier, conversation: c }) : null
  );
  if (!lignes.length) return h("section", { class: "wa-faits", "aria-label": tr("Faits du client") }, tete);
  const valeurDe = (l) => (l.cle === "reste" && l.paye ? tr("Payé") : l.aFixer ? `${l.valeur}, ${tr("heure à fixer")}` : l.valeur);
  const bloc = h(
    "details",
    { class: "wa-faits", open: !faitsReplies.has(c.id) },
    h("summary", null, h("span", null, tr("Faits du client")), explication("faits-copier", tr("touchez pour copier"), { classe: "wa-faits-aide" })),
    tete,
    h(
      "ul",
      { class: "wa-faits-liste" },
      lignes.map((l) =>
        h(
          "li",
          null,
          h(
            "button",
            { type: "button", class: `wa-fait${l.aFixer || (l.cle === "reste" && !l.paye) ? " a-voir" : ""}`, onclick: (e) => copierFait(e.currentTarget, valeurDe(l)) },
            h("span", { class: "wa-fait-libelle" }, tr(l.libelle)),
            h("strong", { class: "wa-fait-valeur" }, valeurDe(l)),
            l.sousTitre ? h("span", { class: "wa-fait-sous" }, l.sousTitre) : null,
            h("span", { class: "wa-fait-copier", "aria-hidden": "true" }, icone("copier", 16))
          )
        )
      )
    )
  );
  bloc.addEventListener("toggle", () => (bloc.open ? faitsReplies.delete(c.id) : faitsReplies.add(c.id)));
  return bloc;
}

// ---- Suivi (migrations 61 et 62) ------------------------------------------------------------------------------------------------------
// « Créer le dossier » ou « Mettre à jour le dossier » : l'Assistant de l'entreprise de la conversation s'ouvre et lit l'échange lui-même
// (texte, photos, PDF). Proposé seulement là où l'Assistant est allumé et permis (comme son onglet).
const assistantDans = (id) => !!id && agentActif(reglagesDe(id)) && ["partenaires.lire", "dossiers.ecrire"].every((d) => permissionsDe(id).includes(d));
// `suggeree` : l'entreprise présélectionnée (bouton principal), toujours modifiable. Pour un client, la question est toujours posée.
function choisirEntreprise(c, prop, suggeree = null) {
  const choix = entitesWhatsApp().filter((e) => assistantDans(e.id));
  const proposee = suggeree || entrepriseProposee(prop, choix);
  return new Promise((resoudre) => {
    let fermer;
    // Résolue avant de fermer : la fermeture rend « null » (fenêtre fermée sans choix), sans effet après un choix.
    const prendre = (e) => (resoudre(e), fermer());
    fermer = modal(
      tr("Dans quelle entreprise ?"),
      h("div", { class: "modal-corps" }, h("p", { class: "aide" }, clientCommun(c) ? tr("Ce client est commun à Secret et à Taxi : le dossier appartient à l'entreprise choisie, la conversation reste aux deux.") : tr("La conversation est à trier. Elle sera rangée dans l'entreprise du dossier une fois le dossier validé.")), h("div", { class: "barre-modal" }, choix.map((e) => h("button", { class: proposee && proposee.id === e.id ? "principal" : "secondaire", type: "button", onclick: () => prendre(e) }, e.nom)))),
      { protege: false, ferme: () => resoudre(null) }
    );
  });
}
// Les photos et PDF à joindre pour l'Assistant : la personne les coche elle-même, aucun par défaut, six au plus. Une capture de virement, de
// compte ou de QR de paiement contient des coordonnées bancaires : elle ne part jamais chez Anthropic. Rend la liste des chemins cochés
// (vide : sans pièce), ou null si la personne a fermé la feuille. Sans photo ni PDF dans la conversation, rien à demander.
async function choisirPieces(c) {
  let messages = [];
  try {
    messages = await etat.store.whatsappMessages(c.id);
  } catch {
    messages = [];
  }
  const pieces = piecesProposees(messages);
  if (!pieces.length) return [];
  let cochees = [];
  return new Promise((resoudre) => {
    const compte = h("p", { class: "aide wa-pieces-compte", "aria-live": "polite" });
    const cases = [];
    const maj = () => {
      compte.textContent = tr("{n} sur {max} cochées", { n: cochees.length, max: PIECES_MAX });
      for (const x of cases) x.disabled = !x.checked && cochees.length >= PIECES_MAX;
    };
    const ligne = (p, i) => {
      const id = `wa-piece-${i}`;
      const caseP = h("input", { type: "checkbox", id, onchange: () => ((cochees = basculerPiece(cochees, p.chemin)), (caseP.checked = cochees.includes(p.chemin)), maj()) });
      cases.push(caseP);
      const vignette = h("span", { class: "wa-piece-vignette", "aria-hidden": "true" }, icone(p.media_type === "application/pdf" ? "regles" : "image", 22));
      if (p.media_type !== "application/pdf")
        lienPhoto(p.media).then((lien) => lien && vignette.replaceChildren(h("img", { src: lien, alt: "" })));
      const qui = p.sens === "entrant" ? tr("Envoyé par le client") : tr("Envoyé par Nani");
      return h("li", null, h("label", { class: "wa-piece", for: id }, caseP, vignette, h("span", { class: "wa-piece-texte" }, h("strong", null, p.legende || p.nom), h("span", null, `${qui} · ${new Date(p.envoye_le).toLocaleString(localeActive(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" })}`))));
    };
    let fermer;
    const fin = (valeur) => (resoudre(valeur), fermer());
    fermer = modal(
      tr("Pièces à joindre"),
      h(
        "div",
        { class: "modal-corps wa-pieces" },
        h("p", { class: "bandeau-info", role: "note" }, tr("Ne cochez jamais une capture de virement, de compte ou de QR de paiement.")),
        h("p", { class: "aide" }, tr("Cochez les photos et PDF utiles au dossier (billet, passeport, réservation d'hôtel), {max} au plus. Rien n'est joint sans votre choix.", { max: PIECES_MAX })),
        h("ul", { class: "wa-pieces-liste" }, pieces.map(ligne)),
        compte,
        h("div", { class: "barre-modal" }, h("button", { class: "principal", type: "button", onclick: () => fin([...cochees]) }, tr("Continuer")))
      ),
      { protege: false, ferme: () => resoudre(null) }
    );
    maj();
  });
}

async function versAssistant(c, prop) {
  let entiteId = c.entite_id;
  // Un client appartient à Secret et à Taxi : « Créer le dossier » demande toujours l'entreprise, la suggestion du tri présélectionnée et
  // modifiable (une excursion ne se crée plus chez Taxi en silence). Une conversation rangée dans l'autre entreprise redevient commune.
  const commun = clientCommun(c);
  if (!entiteId || commun) {
    const choix = entitesWhatsApp().filter((e) => assistantDans(e.id));
    const suggeree = entreprisePourAssistant({ conv: commun ? { ...c, entite_id: null } : c, prop, choix, activeId: etat.entiteId });
    const entreprise = commun ? await choisirEntreprise(c, prop, suggeree) : suggeree || (await choisirEntreprise(c, prop));
    if (!entreprise) return;
    entiteId = entreprise.id;
    if (commun && c.entite_id && c.entite_id !== entiteId) {
      try {
        await modifier("whatsapp_conversations", c.id, { entite_id: null });
      } catch (err) {
        return toast(err.message, true);
      }
    }
  }
  // Les pièces d'abord : fermer la feuille annule tout.
  const pieces = await choisirPieces(c);
  if (pieces === null) return;
  // Une seule discussion par conversation WhatsApp (22.11.2026) : la plus récente ouverte de cette entreprise est rouverte.
  let liee = null;
  try {
    liee = conversationLiee(await etat.store.agentConversations(entiteId), c.id);
  } catch {
    liee = null;
  }
  try {
    sessionStorage.setItem(CLE_DEMANDE_AGENT, JSON.stringify({ id: c.id, mode: modeDossier(c), entite: entiteId, pieces, le: Date.now(), ...(liee ? { agent: liee.id } : {}) }));
  } catch {
    return toast(tr("Ce navigateur refuse le stockage de la page : ouvrez l'Assistant et collez l'échange."), true);
  }
  passerDansEntreprise(c, entiteId);
  naviguer(liee ? `#/agent/${liee.id}` : "#/agent/nouvelle");
}
// ---- Demander à l'assistant (PR B, 21.11.2026) ----------------------------------------------------------------------------------------
// R371-15 (relecture du 29.11.2026) : la mise à jour sur place garde un morceau dont le HTML n'a pas changé, avec ses gestionnaires d'origine.
// Tout objet qu'un gestionnaire utilise (proposition, dossier, preuve) met donc son identifiant dans un attribut data-, qui entre dans la
// signature (views/whatsapp-sur-place.mjs) : une proposition remplacée par une autre au texte identique refait le bouton.
const idDe = (o, cle = "id") => (o && o[cle] != null ? String(o[cle]) : "");
const lier = (el, ids) => {
  if (el) for (const [k, v] of Object.entries(ids)) el.setAttribute(`data-${k}`, v);
  return el;
};
// L'Assistant s'ouvre lié à cette conversation (agent_conversations.whatsapp_conversation_id, comme « Créer le dossier »), dans l'entreprise de
// la conversation, sinon celle proposée par le tri. Une conversation de l'Assistant déjà liée est rouverte. Rien ne part avant que la
// personne tape ou choisisse sa question ; la fonction joint alors les derniers messages. Jamais pour un contact personnel.
function boutonDemander(c, prop) {
  // IA coupée (migration 105) : seul l'automatique est coupé, la demande de Nani reste permise (décision du 22.11.2026).
  if (!demandePermise(c)) return null;
  const possible = c.entite_id ? assistantDans(c.entite_id) : entitesWhatsApp().some((e) => assistantDans(e.id));
  return possible ? h("button", { type: "button", class: "secondaire petit wa-demander", "data-proposition": idDe(prop), onclick: () => demanderAssistant(c, prop) }, icone("assistant", 16), tr("Demander à l'assistant")) : null;
}
// Le même « Demander à l'assistant », en tête de la conversation : 44 px, libellé court, mêmes conditions que boutonDemander.
function boutonAssistantTete(c, prop) {
  if (!boutonDemander(c, prop)) return null;
  return h("button", { type: "button", class: "secondaire wa-assistant", "aria-label": tr("Demander à l'assistant"), "data-proposition": idDe(prop), onclick: (e) => demanderAssistant(c, prop, e.currentTarget) }, icone("assistant", 18), h("span", null, tr("Assistant")));
}
async function demanderAssistant(c, prop, bouton = null) {
  if (!demandePermise(c)) return;
  // Un seul départ par toucher : la lecture des conversations liées prend un instant, un second toucher est ignoré.
  if (bouton) {
    if (bouton.disabled) return;
    bouton.disabled = true;
  }
  try {
    await ouvrirAssistantQuestion(c, prop);
  } finally {
    // Rallumé à la fin, quoi qu'il arrive (fenêtre fermée, erreur) : jamais après un délai fixe (relecture de la PR 355).
    if (bouton) bouton.disabled = false;
  }
}
// L'entreprise quittée pour ouvrir l'Assistant d'une autre : rangée pour le retour sur cette conversation, et le changement est dit.
function passerDansEntreprise(c, entiteId) {
  if (entiteId === etat.entiteId) return;
  try {
    sessionStorage.setItem(CLE_RETOUR_ENTITE, JSON.stringify({ conversation: c.id, entite: etat.entiteId, le: Date.now() }));
  } catch {
    // stockage refusé : on reste dans la nouvelle entreprise
  }
  changerEntite(entiteId, { naviguer: false });
  const e = entite(entiteId);
  if (e) toast(tr("Assistant ouvert dans {nom}.", { nom: e.nom }));
}
async function ouvrirAssistantQuestion(c, prop) {
  let entiteId = c.entite_id;
  if (!entiteId) {
    const choix = entitesWhatsApp().filter((e) => assistantDans(e.id));
    const entreprise = entreprisePourAssistant({ conv: c, prop, choix, activeId: etat.entiteId }) || (await choisirEntreprise(c, prop));
    if (!entreprise) return;
    entiteId = entreprise.id;
  }
  let liee = null;
  try {
    liee = conversationLiee(await etat.store.agentConversations(entiteId), c.id);
  } catch {
    liee = null;
  }
  try {
    // Datée (valable deux minutes) ; `lecture` : conversation d'une entreprise que la personne n'administre pas.
    sessionStorage.setItem(CLE_DEMANDE_AGENT, JSON.stringify({ id: c.id, mode: "question", entite: entiteId, le: Date.now(), ...(peutEcrire(c) ? {} : { lecture: true }), ...(liee ? { agent: liee.id } : {}) }));
  } catch {
    return toast(tr("Ce navigateur refuse le stockage de la page : ouvrez l'Assistant et collez l'échange."), true);
  }
  passerDansEntreprise(c, entiteId);
  naviguer(liee ? `#/agent/${liee.id}` : "#/agent/nouvelle");
}

// Le suivi du défilement de la conversation affichée (fil-defilement.mjs), repris d'un rendu à l'autre.
let suiviFil = null;
// Les bulles inchangées du rendu précédent remplacent les neuves : même nœud, image déjà chargée, aucune hauteur qui bouge.
function reprendreBulles(ancienne, nouvelle) {
  const anciennes = new Map([...ancienne.querySelectorAll("[data-message]")].map((b) => [b.dataset.message, b]));
  for (const b of nouvelle.querySelectorAll("[data-message]")) {
    const a = anciennes.get(b.dataset.message);
    if (a && a.empreinte && a.empreinte === b.empreinte) b.replaceWith(a);
  }
}

// Aller au message (#/whatsapp?c=…&m=…) : le message cité est amené au centre et mis en évidence deux secondes, une fois par adresse.
let messageMontre = "";
function montrerMessage(racine, id) {
  const cible = id ? [...racine.querySelectorAll(".wa-bulle[data-message]")].find((b) => b.dataset.message === id) : null;
  if (!cible) return false;
  cible.scrollIntoView({ block: "center", behavior: "auto" });
  cible.classList.add("wa-bulle-ciblee");
  setTimeout(() => cible.classList.remove("wa-bulle-ciblee"), SURBRILLANCE_MS);
  return true;
}

// Le voucher du dossier relié (Booking confirmation chez Taxi), par l'écran d'envoi habituel (partage de l'image sur iPhone).
// Répondre de n'importe où (29.11.2026) : la conversation s'ouvre dans l'entreprise affichée. Une action qui travaille dans les données d'une
// entreprise (voucher, Booking confirmation) y passe d'abord ; la conversation reste ouverte et le dit.
const boiteDe = (id) => !!id && entitesWhatsApp().some((e) => e.id === id);
function passerDans(entiteId) {
  if (!entiteId || entiteId === etat.entiteId) return;
  changerEntite(entiteId, { naviguer: false });
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  const e = entite(entiteId);
  if (e) toast(tr("Vous êtes maintenant dans {nom}.", { nom: e.nom }));
}
async function envoyerVoucherDuDossier(dossierId) {
  const [{ courseDuDossier }, { envoyerVoucher }] = await Promise.all([import("./creation-course.mjs"), import("./voucher-envoi.mjs")]);
  const d = (etat.brut.dossiers || []).find((y) => y.id === dossierId);
  // « Modifié depuis l'envoi » compte les options, écrites sur la facture.
  await chargerDocumentsDe((etat.brut.reservations || []).filter((r) => r.dossier_id === dossierId)).catch(() => {});
  if (d) passerDans(d.entite_id);
  const x = courseDuDossier(dossierId);
  if (!x.reservation) return toast(tr("Ce dossier n'a pas encore de service à mettre sur un voucher."), true);
  envoyerVoucher(x, { depuisConversation: true });
}
// « Prêt à réserver » (migration 85) : le même « Créer le dossier » que la fiche des faits, ou null.
// Pour un client, l'entreprise est demandée à chaque fois (versAssistant) : il suffit qu'un des deux Assistants soit permis.
const creerPret = (c, prop) =>
  // Jamais pour un Contact personnel (relecture de la PR 317) : rien de lui ne part chez l'IA.
  !lectureSeule && reponsesDe(c) !== "jamais" && (clientCommun(c) ? entitesWhatsApp().some((e) => assistantDans(e.id)) : (!c.entite_id || boiteDe(c.entite_id)) && (c.entite_id ? assistantDans(c.entite_id) : entitesWhatsApp().some((e) => assistantDans(e.id)))) ? () => versAssistant(c, prop) : null;
// `dossier` : celui de la fiche des faits (relié, ou trouvé par le client). « Mettre à jour » demande un dossier relié (l'Assistant ne lit que
// lui) ; le voucher se fait dans l'entreprise ouverte.
function actionsDossier(c, prop, dossier = null) {
  if (lectureSeule) return null;
  // Un client est commun à Secret et à Taxi : « Créer le dossier » reste proposé où que la conversation soit rangée (l'entreprise est demandée).
  const commun = clientCommun(c);
  // Dans l'une ou l'autre entreprise de la boîte, pas seulement celle affichée : l'Assistant s'ouvre dans la bonne (versAssistant).
  const ici = commun || !c.entite_id || boiteDe(c.entite_id);
  const relie = boiteDe(c.entite_id) ? dossierDe(c) : null;
  // IA coupée pour cette conversation (migration 105) : l'Assistant s'ouvre toujours à la demande (décision du 22.11.2026).
  // Jamais pour un Contact personnel (relecture de la PR 317).
  const assistant = reponsesDe(c) !== "jamais" && (commun || !c.entite_id ? entitesWhatsApp().some((e) => assistantDans(e.id)) : assistantDans(c.entite_id));
  const voucherDe = dossier && boiteDe(dossier.entite_id) ? dossier : null;
  const boutons = [
    // Icônes distinctes (WA-20) : dossier, billet ; la bulle reste à l'Assistant de l'en-tête.
    assistant && ici ? h("button", { type: "button", class: "secondaire petit", "data-proposition": idDe(prop), onclick: () => versAssistant(c, prop) }, icone("dossiers", 16), relie ? tr("Mettre à jour le dossier") : tr("Créer le dossier")) : null,
    voucherDe ? h("button", { type: "button", class: "secondaire petit", "data-dossier": idDe(voucherDe), onclick: () => envoyerVoucherDuDossier(voucherDe.id) }, icone("billet", 16), estTaxi(reglagesDe(voucherDe.entite_id)) ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher")) : null,
  ].filter(Boolean);
  return boutons.length ? h("div", { class: "wa-actions-dossier", "data-pas-saisie": "" }, boutons) : null;
}

// Le résumé en trois lignes (fonction « whatsapp », Claude Haiku), repliable ; replié ou non est gardé pour la session.
const resumesReplies = new Set();
function blocResume(c) {
  const lignes = lignesResume(c.resume);
  if (!lignes.length) return null;
  const bloc = h(
    "details",
    { class: "wa-resume", open: !resumesReplies.has(c.id) },
    h(
      "summary",
      null,
      h("span", null, tr("Résumé automatique, à vérifier")),
      c.resume_le ? h("span", { class: "wa-resume-le" }, tr("mis à jour à {heure}", { heure: heureBangkok(c.resume_le) }), resumeEnRetard(c) ? ` ${tr("(avant le dernier message)")}` : null) : null
    ),
    h("ul", null, lignes.map((l) => h("li", null, l)))
  );
  bloc.addEventListener("toggle", () => (bloc.open ? resumesReplies.delete(c.id) : resumesReplies.add(c.id)));
  return bloc;
}

// « Le client a peut-être envoyé une preuve de paiement » : noter le paiement dans le dossier relié (formulaire habituel, prérempli avec le
// reste à payer), ou ignorer (le signal est remis à vide). Nani décide, rien n'est noté seul.
function cartePaiement(c) {
  const p = paiementSignale(c);
  if (!p) return null;
  // Le dossier de l'entreprise de la conversation, affichée ou non : « Noter un paiement » ouvre le dossier dans son entreprise.
  const ici = boiteDe(c.entite_id);
  const dossier = ici ? dossierDe(c) : null;
  const droits = ici ? permissionsDe(c.entite_id) : [];
  const peutNoter = !!dossier && droits.includes("paiements.ecrire") && droits.includes("finances.voir") && !estTaxi(reglagesDe(c.entite_id));
  const ignorer = async (e) => {
    e.currentTarget.disabled = true;
    try {
      await modifier("whatsapp_conversations", c.id, { paiement_signale: null });
      rafraichir();
    } catch (err) {
      e.target.disabled = false;
      toast(err.message, true);
    }
  };
  return h(
    "section",
    { class: "wa-suivi wa-suivi-paiement", "aria-label": tr("Paiement") },
    h("p", null, icone("du", 16), h("strong", null, tr("Le client a peut-être envoyé une preuve de paiement.")), " ", tr(MOTIFS_PAIEMENT[p.motif])),
    lectureSeule
      ? null
      : h(
      "div",
      { class: "wa-suivi-actions", "data-pas-saisie": "" },
      // WA-16 : la saisie s'ouvre au-dessus de la conversation, la preuve du client sous les yeux (views/whatsapp-paiement.mjs).
      peutNoter ? h("button", { class: "secondaire petit", type: "button", "data-dossier": idDe(dossier), "data-preuve": idDe(p, "message_id"), onclick: () => noterPaiementDepuis(c, dossier, p) }, tr("Noter un paiement")) : null,
      h("button", { class: "lien", type: "button", onclick: ignorer }, tr("Ignorer"))
    )
  );
}

async function noterPaiementDepuis(c, dossier, signal) {
  const { noterPaiementWhatsApp } = await import("./whatsapp-paiement.mjs");
  // La preuve : le message signalé (photo ou PDF du client), lien court relu au besoin.
  const m = filAffiche && filAffiche.id === c.id ? filAffiche.messages.find((x) => x.id === signal.message_id) : null;
  const media = m && Array.isArray(m.medias) ? m.medias.find((x) => x && x.chemin) : null;
  let preuve = null;
  if (media) {
    try {
      const url = media.type === "image" || /^image\//.test(media.mime || "") ? await lienPhoto(media) : await etat.store.whatsappLienMedia(media);
      if (url) preuve = { url, nom: media.nom || "" };
    } catch {
      // sans aperçu : la saisie reste possible
    }
  }
  return noterPaiementWhatsApp({ conversation: c, dossier, preuve, apres: () => rafraichir() });
}

// Promesses de Nani devenues des tâches (« WhatsApp, Prénom : … ») : une ligne et un lien vers Tâches.
function lignesTaches(c) {
  const t = tachesPromesse(etat.brut.taches || [], c, clientDe(c));
  return t.map((x) => h("p", { class: "wa-tache" }, icone("taches", 16), h("span", null, tr("Tâche créée : {titre}", { titre: x.titre.replace(/^WhatsApp, /, "") })), h("a", { href: "#/taches" }, tr("Tâches"))));
}

// ---- Conversation : messages ----------------------------------------------------------------------------------------------------
function libelleJour(jour) {
  const auj = jourBangkok(new Date().toISOString());
  const hier = jourBangkok(new Date(Date.now() - 86400000).toISOString());
  if (jour === auj) return tr("Aujourd'hui");
  if (jour === hier) return tr("Hier");
  return new Date(`${jour}T00:00:00Z`).toLocaleDateString(localeActive(), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

// Un lien court du stockage privé, demandé au moment du geste (il expire en cinq minutes). L'onglet s'ouvre tout de suite, sinon Safari le bloque.
async function ouvrirMedia(media) {
  const onglet = window.open("", "_blank");
  const lien = await etat.store.whatsappLienMedia(media, { telecharger: etatMedia(media) === "document" });
  if (lien && onglet) onglet.location.href = lien;
  else {
    if (onglet) onglet.close();
    toast(etat.store.mode === "demo" ? tr("Aperçu indisponible en démonstration.") : tr("Ce fichier n'est plus disponible."), true);
  }
}
// Les liens signés des photos, gardés quatre minutes (fil-defilement.mjs) : un redessin reprend la même adresse, l'image ne se recharge pas.
const liensMedia = cacheLiens();
const lienEnCache = (media) => liensMedia.lire(media && media.chemin);
async function lienPhoto(media, { neuf = false } = {}) {
  const deja = neuf ? null : lienEnCache(media);
  if (deja) return deja;
  const lien = await etat.store.whatsappLienMedia(media).catch(() => null);
  liensMedia.garder(media.chemin, lien);
  return lien;
}
// La photo en grand, par-dessus la conversation (visionneuse.mjs) : on revient exactement où on lisait.
let agrandissement = false;
// Les photos d'un fil (médias « image » lisibles, messages non supprimés), dans l'ordre (WA-13).
export const photosDuFil = (messages = []) => messages.filter((m) => !m.supprime_le && !estLocal(m)).flatMap((m) => (m.medias || []).filter((x) => etatMedia(x) === "image"));
async function agrandirPhoto(media, alt) {
  // Un second toucher pendant la lecture du lien n'ouvre pas une deuxième photo.
  if (agrandissement) return;
  agrandissement = true;
  const lien = await lienPhoto(media).finally(() => (agrandissement = false));
  if (!lien) return toast(etat.store.mode === "demo" ? tr("Aperçu indisponible en démonstration.") : tr("Ce fichier n'est plus disponible."), true);
  // WA-13 : toutes les photos lisibles de la conversation affichée, dans l'ordre du fil ; on ouvre sur celle touchée.
  const photos = filAffiche ? photosDuFil(filAffiche.messages) : [];
  const index = photos.findIndex((m) => m.chemin === media.chemin);
  const liste = index < 0 ? null : photos.map((m) => ({ alt: m.legende || tr("Photo envoyée par le client"), nom: m.nom || `photo-${String(m.chemin || "").split("/").pop()}`, lien: () => lienPhoto(m), telecharger: () => (etat.store.mode === "demo" ? lienPhoto(m) : etat.store.whatsappLienMedia(m, { telecharger: true })) }));
  ouvrirVisionneuse({ src: lien, alt, original: /^https:/.test(lien) ? lien : null, liste, index: Math.max(0, index) });
}
function blocMedia(media) {
  const e = etatMedia(media);
  const legende = media.legende ? h("figcaption", null, media.legende) : null;
  // Pièce jointe partie depuis le champ (WA-01, médias) : en route, l'aperçu local de la photo ; partie, son nom (fichier non gardé).
  if (e === "apercu_local")
    return h("figure", { class: "wa-image" }, h("span", { class: "wa-vignette-boite", style: `--ratio: ${ratioMedia(media)}` }, h("img", { src: media.apercu, alt: media.nom || tr("Photo"), decoding: "async" })), legende);
  if (e === "piece_envoyee")
    return h("p", { class: "wa-media-absent piece_envoyee" }, icone(media.type === "image" ? "image" : "trombone", 16), h("span", null, media.type === "image" ? tr("Photo envoyée depuis Gestion") : media.nom || tr("Document")), h("span", { class: "wa-note" }, tr("(non gardée dans Gestion)")));
  if (LIBELLES_MEDIA[e]) return h("p", { class: `wa-media-absent ${e}` }, icone(e === "attente" ? "horloge" : e === "voucher_envoye" ? "image" : "alerte", 16), tr(LIBELLES_MEDIA[e]));
  if (e === "image") {
    // La place de la photo est réservée avant son chargement (proportions du média, sinon un carré) : la boîte ne change jamais de taille.
    const alt = media.legende || tr("Photo envoyée par le client");
    const boite = h("span", { class: "wa-vignette-boite", style: `--ratio: ${ratioMedia(media)}` });
    const attente = (texte) => boite.replaceChildren(h("span", { class: "wa-vignette-vide" }, icone("image", 22), h("span", null, texte)));
    let reessai = false;
    const montrer = (lien) =>
      boite.replaceChildren(
        h("img", {
          src: lien,
          alt,
          loading: "lazy",
          decoding: "async",
          // Un lien expiré avant le chargement (photo loin dans le fil) : un nouveau lien, une seule fois.
          onerror: async () => {
            if (reessai) return attente(tr("Photo indisponible"));
            reessai = true;
            const neuf = await lienPhoto(media, { neuf: true });
            if (neuf) montrer(neuf);
            else attente(tr("Photo indisponible"));
          },
        })
      );
    const deja = lienEnCache(media);
    if (deja) montrer(deja);
    else {
      attente(tr("Photo en chargement"));
      // La vignette se charge après l'affichage : un lien par photo, sans retenir l'écran.
      lienPhoto(media).then((lien) => (lien ? montrer(lien) : attente(etat.store.mode === "demo" ? tr("Aperçu indisponible en démonstration") : tr("Photo indisponible"))));
    }
    return h("figure", { class: "wa-image" }, h("button", { type: "button", class: "wa-vignette", "aria-label": tr("Ouvrir la photo"), onclick: () => agrandirPhoto(media, alt) }, boite), legende);
  }
  // WA-23 : un vocal se lit dans la bulle (lecteur du navigateur, place réservée). Le lien court est demandé tout de suite, rien n'est
  // téléchargé avant « lecture » (preload none) ; un lien expiré est redemandé une fois.
  if (e === "audio") {
    const boite = h("span", { class: "wa-vocal-boite" });
    const lecteur = h("audio", { controls: true, preload: "none", class: "wa-vocal", "aria-label": tr("Message vocal") });
    let reessai = false;
    const indispo = (texte) => boite.replaceChildren(h("span", { class: "wa-media-absent" }, icone("alerte", 16), texte));
    const charger = (neuf = false) =>
      lienPhoto(media, { neuf }).then((lien) => {
        if (!lien) return indispo(etat.store.mode === "demo" ? tr("Aperçu indisponible en démonstration") : tr("Vocal indisponible"));
        lecteur.src = lien;
        if (!lecteur.isConnected) boite.replaceChildren(lecteur);
      });
    lecteur.addEventListener("error", () => {
      if (reessai) return indispo(tr("Vocal indisponible"));
      reessai = true;
      void charger(true);
    });
    boite.append(lecteur);
    void charger();
    return h("figure", { class: "wa-fichier wa-vocal-media" }, boite, legende);
  }
  const libelle = media.nom || tr(libelleType(e));
  return h("figure", { class: "wa-fichier" }, h("button", { type: "button", class: "secondaire petit", onclick: () => ouvrirMedia(media) }, icone(e === "document" ? "trombone" : "fleche", 16), libelle), legende);
}

// Mise à jour sur place (29.11.2026) : les bulles affichées, par identifiant, le temps de construire l'écran neuf. Une bulle inchangée n'est
// pas refaite : l'écran neuf ne porte qu'un repère vers elle (`vivant`), et la bulle affichée reste où elle est (image chargée, aucune hauteur
// qui bouge, rien de retiré puis remis).
let reprise = null;
// Empreintes d'un message, gardées par objet : un message relu par identifiant remplace l'objet (empreinte recalculée), les autres gardent la
// leur (1 400 bulles : 28 ms de calcul par message reçu sans ce cache, mesuré le 29.11.2026). Sans le statut d'envoi (`base`) : un « remis »
// puis un « lu » ne changent que la ligne de l'heure et la classe, la bulle (et sa photo) reste.
const empreintes = new WeakMap();
function empreintesDe(m) {
  const langue = langueActive();
  const deja = empreintes.get(m);
  if (deja && deja.langue === langue) return deja;
  const e = { langue, empreinte: `${langue}|${empreinteMessage(m)}`, base: `${langue}|${empreinteMessage({ ...m, statut_envoi: null, statut_le: null, erreur_envoi: null })}` };
  empreintes.set(m, e);
  return e;
}
function bulle(m) {
  // Repère discret avant une réponse de Nani : un message du client semble manquer avant elle (migration 100).
  const repere = repereManque(m) ? h("p", { class: "wa-repere-manque" }, tr(LIBELLE_MANQUE)) : null;
  // L'état d'un envoi depuis Gestion change avec l'heure (« envoi… », puis « envoi non confirmé » après 30 s) : il entre dans l'empreinte.
  const { empreinte: fixe, base } = empreintesDe(m);
  const empreinte = m.origine === "gestion" ? `${fixe}|${envoiAVerifier(m) || ""}` : fixe;
  const vivante = reprise && reprise.get(m.id);
  if (vivante && (vivante.empreinte === empreinte || (vivante.empreinteBase === base && !estNonTransmis(m) && majStatutSurPlace(vivante, m, empreinte)))) {
    const tenant = h(vivante.tagName.toLowerCase(), { "data-message": m.id, hidden: true });
    tenant.vivant = vivante;
    return repere && !estNonTransmis(m) ? [repere, tenant] : tenant;
  }
  // WhatsApp n'a pas transmis ce message du client : une ligne qui renvoie au téléphone, à la place de la bulle.
  const noeud = estNonTransmis(m) ? h("p", { class: "wa-bulle entrant wa-non-transmis", "data-message": m.id, role: "note" }, icone("alerte", 16), tr(TEXTE_NON_TRANSMIS, { heure: heureBangkok(m.envoye_le) })) : bulleMessage(m);
  // Ce que la bulle montre : un redessin reprend la bulle déjà affichée si rien n'a changé (reprendreBulles).
  noeud.empreinte = empreinte;
  noeud.empreinteBase = base;
  return repere && !estNonTransmis(m) ? [repere, noeud] : noeud;
}

// Le statut d'une bulle affichée, changé sur place : sa classe, la ligne de l'heure et le détail d'un échec, repris d'une bulle neuve. Les photos
// et le texte ne bougent pas. Rend faux si la bulle n'a pas la forme attendue (elle est alors refaite).
function majStatutSurPlace(vivante, m, empreinte) {
  const neuve = bulleMessage(m);
  const metaV = vivante.querySelector(":scope > .wa-meta");
  const metaN = neuve.querySelector(":scope > .wa-meta");
  if (!metaV || !metaN) return false;
  metaV.replaceWith(metaN);
  const detailV = vivante.querySelector(":scope > .wa-statut-detail");
  const detailN = neuve.querySelector(":scope > .wa-statut-detail");
  if (detailV && detailN) detailV.replaceWith(detailN);
  else if (detailV) detailV.remove();
  else if (detailN) metaN.after(detailN);
  // Un repère passager (message cité, fondu d'arrivée) reste.
  const passagers = ["wa-bulle-ciblee", "wa-arrivee"].filter((c) => vivante.classList.contains(c));
  vivante.className = neuve.className;
  if (passagers.length) vivante.classList.add(...passagers);
  vivante.empreinte = empreinte;
  return true;
}

function bulleMessage(m) {
  // WA-22 : un message supprimé par le client ne montre plus rien de son contenu (règle de conservation : texte et médias effacés), même
  // si une ligne ancienne en garde encore la trace.
  const supprime = !!m.supprime_le;
  const medias = !supprime && Array.isArray(m.medias) ? m.medias : [];
  const texte = !supprime && m.texte && !(medias.length && medias.some((x) => x.legende === m.texte)) ? m.texte : "";
  // Statut d'envoi (migration 64) : envoyé, remis, lu, ou non remis avec la raison de WhatsApp. Discret, à la suite de l'heure.
  const statut = statutEnvoi(m);
  // Message automatique de nuit (migration 132) : envoyé par Gestion à la place de Nani, marqué comme tel au lieu de « Envoyé depuis Gestion ».
  const auto = m.automatique === "nuit";
  const meta = [heureBangkok(m.envoye_le), m.sens === "sortant" && !auto && ORIGINES[m.origine] ? tr(ORIGINES[m.origine]) : "", m.modifie_le ? tr("modifié") : ""].filter(Boolean).join(" · ");
  return h(
    "div",
    { class: `wa-bulle ${m.sens}${m.supprime_le ? " supprime" : ""}${m.type === "reaction" ? " reaction" : ""}${statut && statut.cle === "echec" ? " non-remis" : ""}${estLocal(m) ? " locale" : ""}`, "data-message": m.id },
    m.supprime_le ? h("p", { class: "wa-supprime" }, tr("Supprimé par le client")) : null,
    medias.map(blocMedia),
    texte ? h("p", { class: "wa-texte" }, m.type === "reaction" ? `${tr("Réaction")} ${texte}` : texte) : !medias.length && !supprime ? h("p", { class: "wa-texte wa-type" }, tr(libelleType(m.type))) : null,
    h("p", { class: "wa-meta" }, meta, auto ? h("span", { class: "wa-auto" }, ` · ${tr("Message automatique de nuit")}`) : null, statut ? h("span", { class: `wa-statut ${statut.cle}` }, ` · ${tr(statut.libelle)}`) : null),
    statut && statut.cle === "echec" && m.statut_envoi === "echec" && m.erreur_envoi !== "sans_confirmation" ? h("p", { class: "wa-statut-detail" }, statut.detail ? tr(statut.detail) : m.erreur_envoi || tr("WhatsApp n'a pas remis ce message.")) : null
  );
}

// ---- Proposition de l'agent -------------------------------------------------------------------------------------------------------
async function copier(c, p, zone, bouton, deplier = null) {
  if (bouton.disabled) return;
  // Comme pour l'envoi (audit dev B2) : une réponse remplacée entre-temps (le client a réécrit) ne se copie pas sans le dire.
  if (!toujoursCourante(c, p)) {
    toast(tr("Cette réponse n'est plus la dernière préparée. Rien n'a été copié."), true);
    return rafraichir();
  }
  try {
    await versPressePapiers(zone.value);
    ephemere(bouton, 2500);
    bouton.classList.add("fait");
    // Le libellé reste dans son span (caché sous 380 px, audit mobile n° 3) ; l'étiquette accessible suit.
    bouton.replaceChildren(icone("coche", 20), h("span", { class: "wa-copier-texte" }, tr("Copié")));
    bouton.setAttribute("aria-label", tr("Copié"));
    setTimeout(() => bouton.isConnected && (bouton.classList.remove("fait"), bouton.replaceChildren(icone("copier", 20), h("span", { class: "wa-copier-texte" }, tr("Copier"))), bouton.setAttribute("aria-label", tr("Copier"))), 2500);
    toast(tr("Réponse copiée. Collez-la dans WhatsApp."));
  } catch {
    // Un champ replié (display: none) ne se sélectionne pas : on déplie d'abord (relecture de la PR 355).
    if (deplier) deplier();
    zone.focus();
    zone.select();
    toast(tr("Copie impossible dans ce navigateur. Le texte est sélectionné, copiez-le à la main."), true);
  }
}

// Marquer traitée ou ignorer : les deux boutons sont éteints pendant l'écriture (un double appui ne fait qu'une écriture et un message).
// Un refus n'est « déjà traitée » que si la proposition relue n'est vraiment plus à faire, sinon le vrai message d'erreur.
async function traiter(p, statut, boutons) {
  if (boutons.some((b) => b.disabled)) return;
  boutons.forEach((b) => (b.disabled = true));
  try {
    await modifier("whatsapp_propositions", p.id, { statut });
    brouillons.delete(p.id);
    toast(statut === "traitee" ? tr("Réponse marquée traitée.") : tr("Réponse ignorée."));
    return rafraichir();
  } catch (err) {
    let relue = null;
    try {
      relue = await etat.store.whatsappProposition(p.id);
    } catch {
      // relecture impossible : le message d'origine reste le plus juste
    }
    if (relue && relue.statut !== "a_faire") {
      toast(tr("Cette réponse a déjà été traitée ailleurs."), true);
      return rafraichir();
    }
    toast(err.message, true);
  }
  boutons.forEach((b) => (b.disabled = false));
}

// La proposition affichée est-elle toujours la proposition courante, encore à faire ? Un nouveau message du client la remplace.
const toujoursCourante = (c, p) => {
  const courante = propositionCourante(etat.brut.whatsapp_propositions || [], c.id);
  return !!courante && courante.id === p.id && courante.statut === "a_faire";
};
// Envoi depuis Gestion, d'un message libre (p null) ou de la réponse préparée (p), depuis le champ de saisie (s). Un identifiant d'envoi
// (migration 135) accompagne le texte : un renvoi du même texte après une réponse perdue ne fait partir qu'un message.
async function envoyer(c, p, zone, bouton, apres, s = null) {
  const perimee = () => {
    toast(tr("Cette réponse n'est plus la dernière préparée. Rien n'est parti."), true);
    rafraichir();
  };
  if (bouton.disabled) return;
  if (p && !toujoursCourante(c, p)) return perimee();
  // Une réponse écrite par l'IA part après une confirmation ; un message écrit à la main part à l'Entrée, comme dans WhatsApp.
  if (p && !(await confirmer(tr("Envoyer cette réponse à {nom} depuis Gestion ? Elle part tout de suite du numéro de l'entreprise.", { nom: nomConversation(c, clientDe(c)) }), tr("Envoyer")))) return;
  if (p && !toujoursCourante(c, p)) return perimee();
  const texte = zone.value;
  const cleBloque = p ? p.id : `libre:${c.id}`;
  // Pièce jointe (WA-01, médias) : elle part avec le texte du champ en légende, sous son propre identifiant d'envoi.
  const piece = !p && s && s.mode === "libre" ? s.piece : null;
  let envoiId;
  if (piece) envoiId = piece.envoiId;
  else if (p) {
    const connu = envoisPrepares.get(p.id);
    envoiId = connu && connu.texte === texte ? connu.envoiId : nouvelEnvoiId();
    envoisPrepares.set(p.id, { texte, envoiId });
    textesEnvoyes.set(p.id, texte);
  } else envoiId = libres.envoiPour(c.id, texte);
  bouton.disabled = true;
  if (s) s.envoiEnCours = true;
  // La bulle part tout de suite dans le fil, « envoi… », et le champ se vide (29.11.2026) : rien n'attend la réponse de la fonction pour se
  // voir. Elle sort du fil et le texte revient dans le champ si rien n'est parti ; le vrai message relu la remplace (même identifiant d'envoi).
  let locale = poserLocale(c.id, texte, envoiId, piece);
  if (s) s.vider();
  if (piece) s.retirerPiece({ garderApercu: true });
  const finEnvoi = () => {
    if (s) s.envoiEnCours = false;
  };
  const rendreTexte = () => {
    if (p) brouillons.set(p.id, texte);
    else if (piece) libres.remettre(c.id, texte, null);
    else libres.remettre(c.id, texte, envoiId);
    if (s) s.remettre(texte);
    if (s && piece) s.remettrePiece(piece);
    synchro.rendu(c.id, p ? p.id : null, texte);
  };
  const sansLocale = () => {
    retirerLocale(locale);
    locale = null;
  };
  // Le fil relu d'abord (le vrai message prend la place de la bulle, sans qu'elle disparaisse un instant), puis la bulle part si rien ne l'a
  // remplacée : elle ne reste jamais « envoi… » sans message en base.
  const relireSansLocale = () =>
    actualiserWhatsApp({ tout: true }).then((fait) => {
      sansLocale();
      return fait ? actualiserWhatsApp({}) : redessinerSiWhatsApp();
    });
  const appel = (montants) =>
    piece
      ? etat.store.whatsappEnvoyerPiece({ conversation_id: c.id, envoi_id: envoiId, legende: texte.trim(), fichier: piece.fichier, ...(montants ? { montants_confirmes: montants } : {}) })
      : etat.store.whatsappEnvoyer({ conversation_id: c.id, texte, ...(p ? { proposition_id: p.id } : {}), envoi_id: envoiId, ...(montants ? { montants_confirmes: montants } : {}) });
  // Le brouillon partagé est vidé par la base dans la transaction de l'envoi : plus aucune écriture en retard ne doit le recréer.
  await synchro.avantEnvoi(c.id, p ? p.id : null);
  let r;
  try {
    r = await appel();
  } catch (err) {
    // Une exception (réseau) n'est pas un refus sûr : comme un délai dépassé, le message est peut-être parti. On relit le fil.
    r = { erreur: "reseau", message: err && err.message };
  }
  // Un montant égal au net d'un autre service du catalogue (whatsapp-envoi, 409) : rien n'est parti. La personne confirme d'un clic, le même
  // texte repart avec cette liste, que la fonction revérifie.
  const question = aConfirmerEnvoi(r, texte);
  if (question) {
    if (!(await confirmer(tr(question.texte, question.vars), tr("Envoyer quand même")))) {
      bouton.disabled = false;
      finEnvoi();
      sansLocale();
      rendreTexte();
      rafraichir();
      toast(tr("Rien n'est parti."));
      return apres();
    }
    if (p && !toujoursCourante(c, p)) return (finEnvoi(), sansLocale(), perimee());
    try {
      r = await appel(question.renvoi);
    } catch (err) {
      r = { erreur: "reseau", message: err && err.message };
    }
  }
  finEnvoi();
  if (r && r.demo && !r.ok) {
    bouton.disabled = false;
    sansLocale();
    rendreTexte();
    rafraichir();
    return toast(tr("En démo, rien n'est envoyé."));
  }
  // Déjà rangé avec cet identifiant (double appui, renvoi après une réponse perdue) : le message est là, rien n'est reparti.
  const dejaRecu = !!r && r.erreur === "deja_recu";
  if (!r || (!r.ok && !dejaRecu)) {
    const code = r && r.erreur;
    // Résultat inconnu (délai dépassé, connexion coupée) : le bouton reste éteint et l'écran dit de vérifier dans WhatsApp, jamais « réessayez ».
    // Le message est déjà dans le fil (rangé « envoi » avant l'appel, migration 64) : après 30 secondes, « C'est parti » ou « Pas parti ».
    if (envoiIncertain(code)) {
      if (p) {
        envoisIncertains.add(p.id);
        if (p.statut === "a_faire") p.statut = "envoi";
      } else enDouteLibre.set(c.id, { texte, envoiId: piece ? null : envoiId, piece });
      if (!p && libres.texte(c.id) === texte) libres.vider(c.id);
      toast(tr(erreurEnvoi(code)), true);
      return relireSansLocale();
    }
    // Refus sûr : rien n'est parti, la bulle sort du fil et le texte revient dans le champ, prêt à renvoyer.
    sansLocale();
    rendreTexte();
    bouton.disabled = false;
    // Fiches partenaires illisibles côté serveur (revue PR 298) : un message clair, rien à retirer du texte.
    // « montant_interne:1500 » ou « nom_prestataire:Jade » : la valeur seule, cherchée dans le texte (une valeur sans code reste telle quelle).
    if (code === "contenu_interne") {
      const brut = ((r && r.a_retirer) || []).filter((x) => x !== LECTURE_IMPOSSIBLE && x !== CONTROLE_IMPOSSIBLE);
      const b = bloquantsReponse(brut);
      // Les codes tels quels (une empreinte de montant masqué se recalcule sur le texte, revue de la PR 306), plus les valeurs sans code.
      aRetirer.set(cleBloque, { ...b, noms: [...b.noms, ...brut.filter((x) => !/^[a-z_]+:/.test(String(x)))] });
    }
    rafraichir();
    toast(tr((piece && ERREURS_PIECE[code]) || erreurEnvoi(codeEnvoi(code, r && r.a_retirer))), true);
    if (code === "deja_traitee") return rafraichir();
    return apres();
  }
  // La fonction a rangé le message (et soldé les propositions ouvertes de la conversation pour une réponse préparée) : on le montre sans
  // attendre la relecture. L'id rendu rattache la bulle à son message, même avant que la relecture porte l'identifiant d'envoi.
  if (locale && r.message_id) locale.message_id = r.message_id;
  const maintenant = new Date().toISOString();
  if (p) {
    for (const x of etat.brut.whatsapp_propositions || []) if (x.conversation_id === c.id && ["a_faire", "en_cours", "envoi"].includes(x.statut)) Object.assign(x, { statut: "traitee", traitee_le: maintenant, traitee_par_quoi: "gestion" });
    brouillons.delete(p.id);
    envoisPrepares.delete(p.id);
    choisies.delete(c.id);
  } else if (libres.texte(c.id) === texte) libres.vider(c.id);
  aRetirer.delete(cleBloque);
  bouton.disabled = false;
  if (r.demo) toast(tr("Démo : le message est ajouté au fil, rien n'est parti."));
  else if (p) toast(tr("Message envoyé."));
  // Le fil est relu : le vrai message remplace la bulle « envoi… » sans clignoter (même place, même texte).
  return relireSansLocale();
}

const TRAITEE_PAR = { app: N_("Répondu depuis l'app"), gestion: N_("Envoyé depuis Gestion"), outil: N_("Marquée traitée dans Gestion") };

// Demander une réponse quand le tri n'en a pas préparé (fonction whatsapp-preparer) : elle arrive « en_cours » puis « à faire » par Realtime.
async function preparer(c, bouton) {
  if (bouton.disabled) return;
  bouton.disabled = true;
  const r = await etat.store.whatsappPreparer(c.id);
  if (r && r.ok) {
    // La réponse arrive « en cours » par le temps réel : d'ici là (15 s au plus), le bouton dit « Préparation… » et reste éteint.
    clearTimeout(preparationsDemandees.get(c.id));
    preparationsDemandees.set(c.id, setTimeout(() => (preparationsDemandees.delete(c.id), rafraichir()), 15000));
    const s = saisies.get(c.id);
    if (s) s.majBoutons();
    return;
  }
  bouton.disabled = false;
  toast(tr(erreurPreparer(r && r.erreur)), true);
}

// ---- Envoi au résultat inconnu (migration 64) --------------------------------------------------------------------------------------
// Le message est rangé avant l'appel à Telnyx. Sans réponse sûre après 30 secondes, Nani vérifie dans WhatsApp et le dit : « C'est parti »
// garde le message et solde la réponse ; « Pas parti » retire le message du fil et la réponse revient, prête à renvoyer.
let minuterieEnvoi = null;
async function confirmerEnvoi(c, parti, boutons) {
  if (boutons.some((b) => b.disabled)) return;
  boutons.forEach((b) => (b.disabled = true));
  try {
    await etat.store.whatsappConfirmerEnvoi(c.id, parti);
    const maintenant = new Date().toISOString();
    for (const x of etat.brut.whatsapp_propositions || []) {
      if (x.conversation_id !== c.id) continue;
      if (parti && ["a_faire", "en_cours", "envoi"].includes(x.statut)) Object.assign(x, { statut: "traitee", traitee_le: maintenant, traitee_par_quoi: "gestion" });
      else if (!parti && x.statut === "envoi") (x.statut = "a_faire", envoisIncertains.delete(x.id));
    }
    // Un message écrit à la main et « Pas parti » : il revient dans le champ, avec son identifiant (le message retiré l'a libéré).
    const libre = enDouteLibre.get(c.id);
    enDouteLibre.delete(c.id);
    if (!parti && libre && libre.piece && saisies.get(c.id)) saisies.get(c.id).remettrePiece(libre.piece);
    if (!parti && libre && libres.remettre(c.id, libre.texte, libre.envoiId)) {
      synchro.rendu(c.id, null, libre.texte);
      const s = saisies.get(c.id);
      if (s && s.mode === "libre") s.remettre(libre.texte);
    }
    toast(parti ? tr("Noté : le message est parti.") : libre ? tr("Noté : rien n'est parti. Le message est de nouveau dans le champ.") : tr("Noté : rien n'est parti. La réponse est de nouveau prête."));
    return rafraichir();
  } catch (err) {
    toast(err.message, true);
    boutons.forEach((b) => (b.disabled = false));
  }
}
function carteVerifier(c, doute) {
  const expire = !!doute && envoiAVerifier(doute) === "expire";
  const oui = h("button", { class: "principal petit", type: "button" }, icone("coche", 16), tr("C'est parti"));
  const non = h("button", { class: "secondaire petit", type: "button" }, tr("Pas parti"));
  oui.addEventListener("click", () => confirmerEnvoi(c, true, [oui, non]));
  non.addEventListener("click", () => confirmerEnvoi(c, false, [oui, non]));
  const wa = lienWhatsApp(c.telephone);
  return h(
    "section",
    { class: `wa-prop wa-verifier${expire ? " echec" : ""}`, role: "status", "aria-label": tr("Vérifiez dans WhatsApp") },
    h("p", null, icone("alerte", 16), h("strong", null, tr("Vérifiez dans WhatsApp")), " ", expire ? tr("WhatsApp n'a jamais confirmé cet envoi depuis Gestion.") : tr("L'envoi depuis Gestion n'est pas confirmé.")),
    h("p", { class: "wa-detail" }, tr("Si le message est dans la conversation de l'app, touchez « C'est parti ». Sinon « Pas parti » : il sort du fil et la réponse revient pour un nouvel essai.")),
    lectureSeule ? null : h("div", { class: "wa-prop-actions" }, oui, non, wa ? h("a", { class: "bouton secondaire wa-ouvrir", href: wa, target: "_blank", rel: "noopener" }, icone("whatsapp", 18), tr("Ouvrir dans WhatsApp")) : null)
  );
}

// Aucune réponse préparée pour le dernier message du client : l'état normal depuis le 20.11.2026 (réponses sur demande). Ce que le tri a vu
// s'affiche en petit au-dessus du champ ; « Préparer une réponse » est dans le champ de saisie (vague 2), jamais pour un Contact personnel :
// rien de lui n'est envoyé à l'IA (revue de sécurité de la PR 299).
function ligneSansReponse(c, messages) {
  const raison = raisonSansReponse(c, messages);
  if (!raison) return null;
  return h("div", { class: "wa-sans-reponse" }, h("p", { class: "wa-note" }, tr(raison)));
}

function carteProposition(c, p, messages) {
  // Le client attend et aucune réponse n'est préparée (tri, Contact personnel, agent qui n'a pas su trier) : on le dit.
  if (!p) return etat.brut.whatsapp_propositions_disponible !== false && messages.length && messages[messages.length - 1].sens === "entrant" ? ligneSansReponse(c, messages) : null;
  // « Ignorer » en attente d'écriture (Annuler possible) : déjà ignorée pour l'écran.
  if (p.statut === "a_faire" && ignoresEnAttente.has(p.id)) p = { ...p, statut: "ignoree", traitee_le: null };
  if (p.statut === "envoi") {
    // Moins de 30 secondes : l'appel est peut-être encore en cours. Au-delà, la carte « Vérifiez dans WhatsApp » du fil prend le relais ;
    // une réponse restée « envoi » sans message (avant la migration 64) l'a aussi.
    if (messages.some((m) => envoiAVerifier(m) === "attente")) return h("section", { class: "wa-prop en-cours", "aria-live": "polite" }, h("p", { class: "agent-etape" }, h("span", { class: "agent-point", "aria-hidden": "true" }), tr("Envoi en cours depuis Gestion…")));
    if (envoiConfirme(p, messages, textesEnvoyes.get(p.id))) return h("p", { class: "wa-prop-fait" }, icone("coche", 16), tr(TRAITEE_PAR.gestion));
    return envoiEnDoute(messages) ? null : carteVerifier(c, null);
  }
  // « Fait » ne vaut que pour une proposition au moins aussi récente que le dernier message du client.
  // Nani a déjà répondu depuis (dernier message sortant) : rien à dire.
  const repondu = messages.length > 0 && messages[messages.length - 1].sens === "sortant";
  if ((p.statut === "traitee" || p.statut === "ignoree") && repondu && !propositionAJour(p, messages)) return null;
  if ((p.statut === "traitee" || p.statut === "ignoree") && !propositionAJour(p, messages)) return ligneSansReponse(c, messages);
  if (p.statut === "en_cours") return h("section", { class: "wa-prop en-cours", "aria-live": "polite" }, h("p", { class: "agent-etape" }, h("span", { class: "agent-point", "aria-hidden": "true" }), tr("Réponse en préparation…")));
  if (p.statut === "echec")
    return h("section", { class: "wa-prop echec", role: "status" }, h("p", null, h("strong", null, tr("L'assistant n'a pas pu préparer de réponse.")), " ", tr("Écrivez votre réponse dans le champ ou demandez-en une autre.")), p.erreur ? h("p", { class: "wa-detail" }, libelleErreurProposition(p.erreur) ? tr(libelleErreurProposition(p.erreur)) : p.erreur) : null, ligneSansReponse(c, messages));
  if (p.statut === "traitee" || p.statut === "ignoree")
    return h("p", { class: "wa-prop-fait" }, icone(p.statut === "traitee" ? "coche" : "fermer", 16), p.statut === "ignoree" ? tr("Réponse préparée ignorée") : tr(TRAITEE_PAR[p.traitee_par_quoi] || N_("Répondu")), p.traitee_le ? h("time", { datetime: p.traitee_le }, ` ${quand(p.traitee_le, { langue: langueActive() })}`) : null);
  // À faire : la réponse est dans le champ de saisie, sous le fil (placeSaisie).
  return null;
}

// ---- Champ de saisie (WA-01 et WA-02, vague 2 du 29.11.2026) ---------------------------------------------------------------------------
// Une seule zone d'écriture sous le fil, pour qui peut écrire dans la conversation : un message libre, ou la réponse préparée par l'IA
// quand il y en a une à faire (badge, avertissements, texte retouchable). Le champ est créé une fois par conversation et n'est jamais
// refait : une mise à jour sur place le retrouve par un repère (views/whatsapp-sur-place.mjs, « vivant »), seul ce qui l'entoure change.
// Curseur, sélection, clavier du téléphone et composition (accents) restent. L'envoi passe par la même fonction que la réponse préparée
// (whatsapp-envoi : droit d'écrire, fenêtre de 24 h, contenuInterne, montants à confirmer), avec un identifiant d'envoi (migration 135).
// Un Contact personnel reçoit des messages écrits à la main : seule l'IA est coupée pour lui (pas de « Préparer une réponse »).
const libres = brouillonsLibres({ stockage: (() => { try { return typeof sessionStorage !== "undefined" ? sessionStorage : null; } catch { return null; } })(), proprietaire: () => sessionVue || "" });
// Copie partagée des brouillons entre les appareils de la personne (migration 136) : refaite à chaque changement de session (garderSession).
const storeBrouillons = {
  get whatsappBrouillons() { return etat.store.whatsappBrouillons && (() => etat.store.whatsappBrouillons()); },
  get whatsappGarderBrouillon() { return etat.store.whatsappGarderBrouillon && ((v) => etat.store.whatsappGarderBrouillon(v)); },
  get ecouterBrouillonsWhatsApp() { return etat.store.ecouterBrouillonsWhatsApp && ((f) => etat.store.ecouterBrouillonsWhatsApp(f)); },
};
const nouvelleSynchro = () =>
  synchroBrouillons({
    store: storeBrouillons,
    libres,
    brouillons,
    champ: (id) => saisies.get(id) || null,
    propositionOuverte: (pid) => (etat.brut.whatsapp_propositions || []).some((x) => x.id === pid && x.statut === "a_faire"),
  });
let synchro = nouvelleSynchro();
let derniereOuverte = null;
// ---- Notes internes (lot C, point 4, migration 139) -------------------------------------------------------------------------------------
// Écrites par l'équipe pour l'équipe, à côté des messages, dans une table à part : jamais envoyées, jamais lues par l'IA ni exportées vers
// le client (tout cela lit whatsapp_messages). Gardées ici par conversation, relues à l'ouverture et à chaque changement annoncé en direct.
const notesParConv = new Map();
let notesDisponibles = null;
let arretNotes = null;
async function chargerNotes(id) {
  if (!id || !etat.store.whatsappNotes) return;
  let lues;
  try {
    lues = await etat.store.whatsappNotes(id);
  } catch (err) {
    return console.warn(err);
  }
  if (lues === null) return void (notesDisponibles = false);
  notesDisponibles = true;
  if (JSON.stringify(notesParConv.get(id) || []) === JSON.stringify(lues)) return;
  notesParConv.set(id, lues);
  if (lireAdresse(location.hash).conversation === id) rafraichir();
}
function ecouterNotes() {
  if (arretNotes) arretNotes();
  arretNotes = etat.store.ecouterNotesWhatsApp ? etat.store.ecouterNotesWhatsApp(() => derniereOuverte && chargerNotes(derniereOuverte)) : null;
}
const notesPossibles = (c) => notesDisponibles === true && !lectureSeule && peutEcrire(c) && !!etat.store.whatsappAjouterNote;
function ecrireNote(c) {
  const zone = h("textarea", { id: "wa-note-texte", rows: 4, maxlength: 2000, "aria-describedby": "wa-note-aide" });
  const erreur = h("p", { class: "erreur-form", role: "alert", hidden: true });
  const enregistrer = h("button", { class: "principal", type: "button" }, tr("Enregistrer la note"));
  let fermer;
  enregistrer.addEventListener("click", async () => {
    const texte = zone.value.trim();
    if (!texte) return void ((erreur.hidden = false), (erreur.textContent = tr("La note est vide.")));
    enregistrer.disabled = true;
    try {
      const n = await etat.store.whatsappAjouterNote({ conversation_id: c.id, organisation_id: c.organisation_id, texte });
      notesParConv.set(c.id, [...(notesParConv.get(c.id) || []), n]);
      fermer();
      toast(tr("Note ajoutée. Elle ne part jamais au client."));
      rafraichir();
    } catch (err) {
      enregistrer.disabled = false;
      erreur.hidden = false;
      erreur.textContent = err.message === "droit_manquant" ? tr("Votre rôle ne permet pas d'écrire dans cette conversation.") : err.message;
    }
  });
  fermer = modal(
    tr("Note interne"),
    h("div", { class: "modal-corps" }, h("label", { for: "wa-note-texte" }, tr("Note pour l'équipe")), zone, h("p", { class: "aide", id: "wa-note-aide" }, tr("Visible par l'équipe seulement. Jamais envoyée au client, jamais lue par l'IA.")), erreur, h("div", { class: "barre-modal" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), enregistrer)),
    { feuille: true }
  );
  setTimeout(() => zone.focus(), 0);
}
function bulleNote(n) {
  const moi = etat.session && n.auteur === etat.session.id;
  const effacer = async (e) => {
    const b = e.currentTarget;
    if (!(await confirmer(tr("Effacer cette note interne ?"), tr("Effacer")))) return;
    b.disabled = true;
    try {
      await etat.store.whatsappEffacerNote(n.id);
      notesParConv.set(n.conversation_id, (notesParConv.get(n.conversation_id) || []).filter((x) => x.id !== n.id));
      rafraichir();
    } catch (err) {
      b.disabled = false;
      toast(err.message === "droit_manquant" ? tr("Seul son auteur peut effacer une note.") : err.message, true);
    }
  };
  return h(
    "div",
    { class: "wa-note-interne", "data-message": `note:${n.id}`, role: "note", "aria-label": tr("Note interne") },
    h("p", { class: "wa-note-tete" }, icone("crayon", 14), h("span", null, n.auteur_nom ? tr("Note interne de {nom}", { nom: n.auteur_nom }) : tr("Note interne")), h("time", { datetime: n.cree_le }, heureBangkok(n.cree_le))),
    h("p", { class: "wa-note-texte" }, n.texte),
    moi && !lectureSeule ? h("button", { class: "lien wa-note-effacer", type: "button", onclick: effacer }, tr("Effacer")) : null
  );
}
// Changement de conversation : le brouillon de la précédente part tout de suite vers les autres appareils. Rend vrai si une autre
// conversation s'ouvre (le focus va alors sur son titre, WA-09).
function changerOuverte(id) {
  const neuve = !!id && id !== derniereOuverte;
  if (neuve) void chargerNotes(id);
  if (derniereOuverte && derniereOuverte !== id) void synchro.quitter(derniereOuverte);
  // La recherche dans le fil vaut pour la conversation où elle a été ouverte.
  if (rechercheFil.id && rechercheFil.id !== id) fermerRechercheFil(false);
  derniereOuverte = id || null;
  return neuve;
}
// WA-09 : à l'ouverture d'une conversation (clic, Entrée, J ou K), le focus va sur son titre ; Tab mène ensuite au fil et au champ. Jamais
// pris à un champ où l'on écrit (recherche, nom) : seulement si le focus était sur la page, dans la liste ou déjà dans le fil.
function focusTitre(racine) {
  const titre = racine && racine.querySelector(".wa-fil .wa-fil-titre h2, .wa-fil h2");
  if (!titre) return;
  const actif = document.activeElement;
  if (actif && actif !== document.body && !actif.closest(".wa-liste, .wa-fil") && actif.id !== "principal") return;
  titre.tabIndex = -1;
  titre.focus({ preventScroll: true });
}
const saisies = new Map();
// Réponse préparée mise dans le champ à la demande (elle était arrivée pendant que la personne écrivait autre chose) : conversation → proposition.
const choisies = new Map();
// Texte parti sans réponse sûre (délai dépassé) : remis dans le champ si la personne dit « Pas parti ».
const enDouteLibre = new Map();
// « Ignorer » attend quelques secondes avant d'écrire (WA-02) : « Annuler » dans le message suffit à garder la réponse. La base ne permet
// pas de repasser une réponse ignorée à « à faire » (migration 59) : rien n'est écrit tant que le délai court.
const ignoresEnAttente = new Map();
// Identifiant d'envoi d'une réponse préparée, par proposition : le même tant que le texte ne change pas.
const envoisPrepares = new Map();
// Préparation demandée, réponse pas encore arrivée : conversation → minuterie.
const preparationsDemandees = new Map();
// Rendu en cours sur place : le champ affiché est désigné par un repère, il ne quitte jamais l'écran.
let rendreSurPlace = false;
// Téléphone (même requête que la feuille de style) ou écran tactile sans souris : Entrée va à la ligne, le bouton envoie.
const tactile = () => typeof matchMedia === "function" && (matchMedia("not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches || matchMedia("(hover: none) and (pointer: coarse)").matches);
const propositionAFaire = (p) => !!p && p.statut === "a_faire" && !ignoresEnAttente.has(p.id);

// Une photo choisie, déposée ou collée : lue par le navigateur (largeur, hauteur), réduite et réencodée en JPEG si elle dépasse 5 Mo ou
// 4 096 px, ou si WhatsApp ne la prend pas telle quelle (HEIC de l'iPhone, GIF). Rend { fichier, largeur, hauteur }.
async function preparerPhoto(fichier, nature) {
  if (typeof createImageBitmap !== "function") {
    if (nature.convertir || fichier.size > IMAGE_MAX_OCTETS) throw new Error("image_invalide");
    return { fichier };
  }
  const bmp = await createImageBitmap(fichier, { imageOrientation: "from-image" });
  try {
    if (!doitReduire({ size: fichier.size, largeur: bmp.width, hauteur: bmp.height, convertir: nature.convertir })) return { fichier, largeur: bmp.width, hauteur: bmp.height };
    const d = dimensionsReduites(bmp.width, bmp.height, 2560);
    const toile = document.createElement("canvas");
    toile.width = d.largeur;
    toile.height = d.hauteur;
    toile.getContext("2d").drawImage(bmp, 0, 0, d.largeur, d.hauteur);
    for (const q of [0.85, 0.72, 0.6]) {
      const blob = await new Promise((ok) => toile.toBlob(ok, "image/jpeg", q));
      if (blob && blob.size <= IMAGE_MAX_OCTETS) return { fichier: new File([blob], `${String(fichier.name || "photo").replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" }), ...d };
    }
    throw new Error("image_trop_grosse");
  } finally {
    if (bmp.close) bmp.close();
  }
}
// ---- Recherche dans la liste (WA-08) ---------------------------------------------------------------------------------------------------
// Le champ sous le titre : les conversations en mémoire filtrées tout de suite (nom, numéro, dernier message), puis les messages trouvés par
// la base (whatsapp_rechercher : droits et entreprise appliqués par la base, jamais un contact personnel), surlignés ; un résultat ouvre la
// conversation sur le message (messageCible). Le champ est refait à chaque rendu avec la même forme : la mise à jour sur place garde
// l'affiché (texte, curseur, focus) ; son état vit ici.
const rechercheListe = { q: "", pourQ: "", resultats: [], enCours: false, minuteur: null, tour: 0 };
function chercherDansListe(valeur) {
  rechercheListe.q = valeur;
  const q = requete(valeur);
  clearTimeout(rechercheListe.minuteur);
  if (!q) {
    Object.assign(rechercheListe, { pourQ: "", resultats: [], enCours: false });
    return rafraichir();
  }
  rechercheListe.enCours = q !== rechercheListe.pourQ;
  rafraichir();
  const tour = ++rechercheListe.tour;
  rechercheListe.minuteur = setTimeout(async () => {
    let lignes = [];
    try {
      lignes = (etat.store.whatsappRechercher && (await etat.store.whatsappRechercher(q, { lim: 30 }))) || [];
    } catch {
      lignes = [];
    }
    if (tour !== rechercheListe.tour) return;
    Object.assign(rechercheListe, { pourQ: q, resultats: lignes, enCours: false });
    rafraichir();
  }, 250);
}
function champRechercheListe() {
  const champ = h("input", { type: "search", class: "wa-recherche-champ", autocomplete: "off", spellcheck: "false", enterkeyhint: "search", placeholder: tr("Nom, numéro ou message"), "aria-label": tr("Rechercher dans les conversations") });
  champ.value = rechercheListe.q;
  champ.addEventListener("input", () => chercherDansListe(champ.value));
  champ.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && champ.value) (e.preventDefault(), e.stopPropagation(), (champ.value = ""), chercherDansListe(""));
    // Flèche bas : le premier résultat.
    if (e.key === "ArrowDown") {
      const premier = champ.closest(".wa-liste") && champ.closest(".wa-liste").querySelector(".wa-recherche-resultats a");
      if (premier) (e.preventDefault(), premier.focus());
    }
  });
  return h("label", { class: "wa-recherche", "data-cle": "recherche" }, icone("recherche", 18), champ);
}
function resultatsRecherche(conversations, courantes, idOuvert) {
  const q = requete(rechercheListe.q);
  const parId = new Map(conversations.map((c) => [c.id, c]));
  const trouvees = conversations.filter((c) => conversationCorrespond({ nom: nomConversation(c, clientDe(c)), telephone: c.telephone, apercu: c.dernier_texte || "" }, q));
  const messages = rechercheListe.pourQ === q ? resultatsMessages(rechercheListe.resultats, parId) : [];
  const marque = (texte) => morceaux(texte, q).map((m) => (m.trouve ? h("mark", null, m.texte) : m.texte));
  return h(
    "div",
    { class: "wa-recherche-resultats", "data-cle": "resultats", role: "region", "aria-label": tr("Résultats de la recherche") },
    h("p", { class: "wa-recherche-bilan", role: "status" }, rechercheListe.enCours ? tr("Recherche dans les messages…") : [trouvees.length ? (trouvees.length === 1 ? tr("1 conversation") : tr("{n} conversations", { n: trouvees.length })) : "", messages.length ? (messages.length === 1 ? tr("1 message") : tr("{n} messages", { n: messages.length })) : ""].filter(Boolean).join(" · ")),
    trouvees.length ? h("h2", { class: "wa-recherche-titre" }, tr("Conversations")) : null,
    trouvees.length ? h("ul", { class: "wa-conversations" }, trouvees.slice(0, 30).map((c) => ligneConversation(c, courantes.get(c.id), c.id === idOuvert))) : null,
    messages.length ? h("h2", { class: "wa-recherche-titre" }, tr("Messages")) : null,
    messages.length
      ? h(
          "ul",
          { class: "wa-resultats" },
          messages.map((r) => {
            const c = parId.get(r.conversation_id);
            return h(
              "li",
              { "data-message": r.message_id },
              h(
                "a",
                { class: "wa-resultat", href: `#/whatsapp?c=${encodeURIComponent(r.conversation_id)}&m=${encodeURIComponent(r.message_id)}` },
                h("span", { class: "wa-resultat-tete" }, h("strong", null, nomConversation(c, clientDe(c))), h("time", { datetime: r.envoye_le }, quand(r.envoye_le, { langue: langueActive() }))),
                h("span", { class: "wa-resultat-extrait" }, ...marque(extrait(r.extrait, q)))
              )
            );
          })
        )
      : null,
    !trouvees.length && !messages.length && !rechercheListe.enCours ? h("p", { class: "aide wa-liste-vide" }, tr("Rien trouvé. Les contacts personnels ne sont jamais cherchés.")) : null
  );
}

// ---- Recherche dans la conversation (WA-08) ---------------------------------------------------------------------------------------------
// Les messages affichés (chargés), surlignés sans toucher aux bulles (API CSS Custom Highlight ; sans elle, la bulle trouvée est marquée),
// « 2 sur 5 », Entrée ou ↓ suivant, Maj+Entrée ou ↑ précédent, Échap ferme. Un message plus ancien que ceux chargés : la recherche de la liste.
const rechercheFil = { id: null, q: "", i: 0, compteur: "", observateur: null, minuteur: null };
function basculerRechercheFil(id) {
  if (rechercheFil.id === id) return fermerRechercheFil();
  fermerRechercheFil(false);
  Object.assign(rechercheFil, { id, q: "", i: 0, compteur: "" });
  rafraichir();
  setTimeout(() => {
    const champ = document.querySelector(".wa-fil-recherche input");
    if (champ) champ.focus();
  }, 0);
}
function fermerRechercheFil(redessiner = true) {
  if (rechercheFil.observateur) rechercheFil.observateur.disconnect();
  clearTimeout(rechercheFil.minuteur);
  Object.assign(rechercheFil, { id: null, q: "", i: 0, compteur: "", observateur: null });
  if (typeof CSS !== "undefined" && CSS.highlights) (CSS.highlights.delete("wa-trouve"), CSS.highlights.delete("wa-trouve-actif"));
  for (const b of document.querySelectorAll(".wa-bulle.wa-trouvee, .wa-bulle.wa-trouvee-active")) b.classList.remove("wa-trouvee", "wa-trouvee-active");
  if (redessiner) {
    rafraichir();
    setTimeout(() => {
      const loupe = document.querySelector(".wa-fil .wa-loupe");
      if (loupe) loupe.focus();
    }, 0);
  }
}
function barreRechercheFil() {
  const champ = h("input", { type: "search", class: "wa-fil-recherche-champ", autocomplete: "off", spellcheck: "false", enterkeyhint: "search", placeholder: tr("Chercher dans les messages"), "aria-label": tr("Chercher dans les messages") });
  champ.value = rechercheFil.q;
  champ.addEventListener("input", () => ((rechercheFil.q = champ.value), (rechercheFil.i = 0), surlignerFil(true)));
  champ.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), fermerRechercheFil());
    if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), allerTrouve(e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1));
  });
  return h(
    "div",
    { class: "wa-fil-recherche", "data-cle": "recherche-fil", role: "search" },
    icone("recherche", 18),
    champ,
    h("span", { class: "wa-fil-recherche-compteur", role: "status" }, rechercheFil.compteur),
    h("button", { class: "bouton-icone lien", type: "button", "aria-label": tr("Résultat précédent"), onclick: () => allerTrouve(-1) }, icone("chevron-gauche", 20)),
    h("button", { class: "bouton-icone lien", type: "button", "aria-label": tr("Résultat suivant"), onclick: () => allerTrouve(1) }, icone("chevron-droite", 20)),
    h("button", { class: "bouton-icone lien", type: "button", "aria-label": tr("Fermer la recherche"), onclick: () => fermerRechercheFil() }, icone("fermer", 20))
  );
}
function allerTrouve(pas) {
  rechercheFil.i = positionSuivante(rechercheFil.i, rechercheFil.total || 0, pas);
  surlignerFil(true);
}
// Les passages trouvés dans les bulles affichées : surlignés, le courant mis en avant et amené au milieu si `deplacer`.
function surlignerFil(deplacer) {
  const zone = document.querySelector(".wa-fil .wa-messages");
  const compteur = document.querySelector(".wa-fil-recherche-compteur");
  if (!zone || !rechercheFil.id) return;
  if (!rechercheFil.observateur && typeof MutationObserver === "function") {
    rechercheFil.observateur = new MutationObserver(() => {
      clearTimeout(rechercheFil.minuteur);
      rechercheFil.minuteur = setTimeout(() => surlignerFil(false), 120);
    });
    rechercheFil.observateur.observe(zone, { childList: true, subtree: true, characterData: true });
  }
  const q = requete(rechercheFil.q);
  const trouves = [];
  if (q)
    for (const el of zone.querySelectorAll(".wa-bulle:not([hidden]) .wa-texte, .wa-bulle:not([hidden]) figcaption")) {
      const marche = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = marche.nextNode(); n; n = marche.nextNode())
        for (const [a, b] of occurrences(n.data, q)) {
          const r = document.createRange();
          r.setStart(n, a);
          r.setEnd(n, b);
          trouves.push({ r, bulle: el.closest(".wa-bulle") });
        }
    }
  rechercheFil.total = trouves.length;
  if (rechercheFil.i >= trouves.length) rechercheFil.i = Math.max(0, trouves.length - 1);
  const actif = trouves[rechercheFil.i] || null;
  for (const b of zone.querySelectorAll(".wa-bulle.wa-trouvee, .wa-bulle.wa-trouvee-active")) b.classList.remove("wa-trouvee", "wa-trouvee-active");
  if (typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function") {
    CSS.highlights.set("wa-trouve", new Highlight(...trouves.filter((t) => t !== actif).map((t) => t.r)));
    if (actif) CSS.highlights.set("wa-trouve-actif", new Highlight(actif.r));
    else CSS.highlights.delete("wa-trouve-actif");
  } else for (const t of trouves) t.bulle.classList.add(t === actif ? "wa-trouvee-active" : "wa-trouvee");
  rechercheFil.compteur = !q ? "" : trouves.length ? tr("{n} sur {total}", { n: rechercheFil.i + 1, total: trouves.length }) : tr("Aucun résultat dans les messages chargés");
  if (compteur) compteur.textContent = rechercheFil.compteur;
  if (deplacer && actif) actif.bulle.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// ---- Menu de bulle (lot C, point 2) ------------------------------------------------------------------------------------------------------
// « Copier le message » : clic droit sur une bulle (appui long sur Android), ou le petit bouton qui apparaît au survol d'une bulle sur
// ordinateur. Répondre à un message précis et réagir ne sont pas proposés : la doc Telnyx de la coexistence n'en dit rien et le schéma de
// l'API n'a pas le champ de citation (lus le 29.11.2026) ; à tester avec Telnyx avant de les montrer.
let menuBullePose = false;
const texteDeBulle = (id) => {
  const m = filAffiche && filAffiche.messages.find((x) => x.id === id);
  if (!m || m.supprime_le) return "";
  return [m.texte, ...(m.medias || []).map((x) => x && x.legende)].filter(Boolean).filter((x, i, t) => t.indexOf(x) === i).join("\n").trim();
};
function ouvrirMenuBulle(bulle, ancre) {
  const texte = texteDeBulle(bulle.dataset.message);
  if (!texte) return false;
  let fermer = () => {};
  const copierB = h("button", { type: "button", onclick: async () => {
    fermer();
    try {
      await versPressePapiers(texte);
      toast(tr("Message copié."));
    } catch {
      toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true);
    }
  } }, icone("copier", 18), tr("Copier le message"));
  fermer = menuAncre(ancre, tr("Message"), h("div", null, copierB));
  return true;
}
function poserMenuBulle() {
  if (menuBullePose || typeof document === "undefined") return;
  menuBullePose = true;
  document.addEventListener("contextmenu", (e) => {
    const b = e.target && e.target.closest ? e.target.closest(".wa-fil .wa-bulle[data-message]") : null;
    // Un texte sélectionné garde le menu du navigateur (Copier, Rechercher…).
    if (!b || String(window.getSelection && window.getSelection()) || b.classList.contains("locale")) return;
    if (ouvrirMenuBulle(b, b)) e.preventDefault();
  });
  // Ordinateur : un bouton « … » discret dans la bulle survolée (un seul, déplacé de bulle en bulle).
  if (typeof matchMedia !== "function" || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  const outil = h("button", { class: "wa-bulle-outil", type: "button", "aria-label": tr("Actions du message"), title: tr("Actions du message"), "aria-haspopup": "menu" }, icone("ellipsis", 16));
  outil.addEventListener("click", (e) => {
    e.stopPropagation();
    const b = outil.closest(".wa-bulle");
    if (b) ouvrirMenuBulle(b, outil);
  });
  document.addEventListener("mouseover", (e) => {
    const b = e.target && e.target.closest ? e.target.closest(".wa-fil .wa-bulle[data-message]") : null;
    if (!b || b.classList.contains("locale") || !texteDeBulle(b.dataset.message)) return;
    if (outil.parentNode !== b) b.append(outil);
  });
}

// ---- Clavier de la boîte (WA-09) --------------------------------------------------------------------------------------------------------
// Hors d'un champ et sans fenêtre ouverte : J conversation suivante, K précédente, R répondre (focus dans le champ). Dans la liste, flèches
// haut et bas d'une conversation à l'autre (Entrée l'ouvre). Listés dans l'aide « ? » (app.mjs). Posé une fois.
let clavierPose = false;
export const liensConversations = (racine) => [...racine.querySelectorAll(".wa-liste a[href*='?c=']")].filter((a) => a.offsetParent !== null || a.getClientRects().length);
function poserClavier() {
  if (clavierPose || typeof document === "undefined") return;
  clavierPose = true;
  document.addEventListener("keydown", (e) => {
    const racine = document.querySelector("#principal > .wa");
    if (!racine || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || document.querySelector(".modal-fond")) return;
    const cible = e.target;
    const dansChamp = cible && cible.matches && cible.matches("input, textarea, select, [contenteditable]");
    const liens = liensConversations(racine);
    const ici = cible && cible.closest ? cible.closest(".wa-liste a[href*='?c=']") : null;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && ici && !dansChamp) {
      const i = liens.indexOf(ici);
      const suivant = liens[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (suivant) (e.preventDefault(), suivant.focus());
      return;
    }
    if (dansChamp) return;
    const k = e.key.toLowerCase();
    if (k === "j" || k === "k") {
      const ouverte = lireAdresse(location.hash).conversation || "";
      const i = liens.findIndex((a) => a.getAttribute("href").includes(`c=${ouverte}`));
      const suivant = i < 0 ? liens[0] : liens[i + (k === "j" ? 1 : -1)];
      if (!suivant) return;
      e.preventDefault();
      location.hash = suivant.getAttribute("href");
    } else if (k === "r") {
      const zone = racine.querySelector(".wa-fil .wa-saisie-texte");
      if (!zone || zone.disabled) return;
      e.preventDefault();
      zone.focus();
    }
  });
}

// Glisser-déposer un fichier sur la conversation ouverte : il devient la pièce jointe de son champ (WA-01, médias). Posé une fois.
let depotPose = false;
function poserDepot() {
  if (depotPose || typeof document === "undefined") return;
  depotPose = true;
  const saisieSous = (cible) => {
    const fil = cible && cible.closest ? cible.closest(".wa-fil") : null;
    const n = fil && fil.querySelector(".wa-saisie[data-conversation]");
    const s = n && saisies.get(n.dataset.conversation);
    return s && s.mode === "libre" && !s.noeud.querySelector(".wa-joindre").hidden ? { fil, s } : null;
  };
  const avecFichiers = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  let survol = null;
  const fin = () => {
    if (survol) survol.classList.remove("wa-depot");
    survol = null;
  };
  document.addEventListener("dragover", (e) => {
    if (!avecFichiers(e)) return;
    const ici = saisieSous(e.target);
    if (!ici) return fin();
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (survol !== ici.fil) (fin(), (survol = ici.fil), survol.classList.add("wa-depot"));
  });
  document.addEventListener("dragleave", (e) => {
    if (survol && (!e.relatedTarget || !survol.contains(e.relatedTarget))) fin();
  });
  document.addEventListener("drop", (e) => {
    if (!avecFichiers(e)) return;
    const ici = saisieSous(e.target);
    fin();
    if (!ici) return;
    e.preventDefault();
    const { fichier, ignores } = premierFichier(e.dataTransfer.files);
    if (fichier) void ici.s.poserPiece(fichier, { ignores });
  });
}

function placeSaisie(c, contexte) {
  poserDepot();
  poserClavier();
  poserMenuBulle();
  const s = saisieDe(c);
  s.maj(contexte);
  if (rendreSurPlace && s.noeud.isConnected) {
    const repere = h("div", { hidden: true, "data-cle": "saisie", "data-repere": "" });
    repere.vivant = s.noeud;
    return repere;
  }
  return s.noeud;
}

function saisieDe(c) {
  const deja = saisies.get(c.id);
  if (deja) return deja;
  const id = c.id;
  const zone = h("textarea", { id: `wa-saisie-${id}`, class: "wa-saisie-texte", rows: 1, spellcheck: "true", autocomplete: "off", "aria-label": tr("Message"), placeholder: tr("Écrire un message") });
  zone.setAttribute("enterkeyhint", tactile() ? "enter" : "send");
  const envoyerBouton = h("button", { class: "principal wa-envoyer", type: "button", title: tr("Envoyer (Entrée). Maj+Entrée pour aller à la ligne.") }, icone("envoyer", 18), h("span", { class: "wa-envoyer-texte" }, tr("Envoyer")));
  envoyerBouton.setAttribute("aria-label", tr("Envoyer"));
  const preparerBouton = h("button", { class: "secondaire wa-saisie-preparer", type: "button" }, icone("etincelle", 18), h("span", null, tr("Préparer une réponse")));
  const copierBouton = h("button", { class: "secondaire wa-copier", type: "button" }, icone("copier", 18), h("span", { class: "wa-copier-texte" }, tr("Copier")));
  copierBouton.setAttribute("aria-label", tr("Copier"));
  copierBouton.setAttribute("title", tr("Copier"));
  const ouvrirLien = h("a", { class: "bouton secondaire wa-ouvrir", target: "_blank", rel: "noopener", "aria-label": tr("Ouvrir dans WhatsApp"), title: tr("Ouvrir dans WhatsApp") }, icone("whatsapp", 18), h("span", null, tr("Ouvrir dans WhatsApp")));
  // WA-01, médias : trombone, sélecteur de fichiers caché, pièce affichée au-dessus du champ (une par message, le texte devient la légende).
  const selecteurFichier = h("input", { type: "file", accept: ACCEPTE, hidden: true, class: "wa-fichier-choix", tabindex: "-1" });
  const joindreBouton = h("button", { class: "secondaire wa-joindre", type: "button", title: tr("Joindre une photo ou un document"), "aria-label": tr("Joindre une photo ou un document") }, icone("trombone", 18));
  const pieceBloc = h("div", { class: "wa-jointe", hidden: true, role: "group", "aria-label": tr("Pièce jointe") });
  // Lot C, point 1 : la liste des réponses enregistrées, ouverte par « / » dans le champ.
  const reponsesBloc = h("div", { class: "wa-reponses", hidden: true });
  const tete = h("div", { class: "wa-saisie-tete" });
  const prete = h("div", { class: "wa-saisie-prete", role: "status", hidden: true });
  const avs = h("ul", { class: "wa-avertissements", hidden: true });
  const fenetreNote = h("p", { class: "wa-saisie-fenetre", hidden: true });
  const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true });
  // R371-10 : une version plus récente du brouillon, tapée sur un autre appareil, a remplacé le texte de celui-ci : il reste proposé ici.
  const autreAppareil = h("p", { class: "wa-saisie-autre", role: "status", hidden: true });
  const morceaux = h("div", { class: "wa-morceaux", hidden: true });
  const pourquoi = h("p", { class: "wa-detail", hidden: true });
  const gestes = h("span", { class: "wa-saisie-gestes" });
  const ligne = h("div", { class: "wa-saisie-ligne" }, joindreBouton, selecteurFichier, zone, envoyerBouton);
  // WA-03 (relevé du 29.11.2026, réponse préparée à 1280×720) : « Marquer traitée » et « Ignorer » sont dans la rangée du badge, pas dans une
  // seconde rangée d'outils ; les messages gardent leur part du fil.
  const outils = h("div", { class: "wa-saisie-outils" }, preparerBouton, copierBouton, ouvrirLien, morceaux);
  const noeud = h(
    "section",
    // Hors saisie (audit dev B2) : le texte survit au redessin (brouillons, sessionStorage), il ne fige pas l'écran ; data-brouillon sur le
    // champ retient seulement le rechargement de la page.
    { class: "wa-saisie", "data-cle": "saisie", "aria-label": tr("Écrire au client"), "data-pas-saisie": "", "data-conversation": id },
    prete,
    tete,
    avs,
    fenetreNote,
    pieceBloc,
    reponsesBloc,
    autreAppareil,
    ligne,
    alerte,
    outils,
    pourquoi
  );
  // État courant, posé par maj.
  const s = { id, noeud, zone, mode: "libre", propId: null, ctx: null, envoiEnCours: false, piece: null };

  // Le champ se redessine à chaque événement, parfois entre l'appui et le relâchement : un bouton remplacé à ce moment ne reçoit aucun clic.
  // Les boutons ne sont donc refaits que si ce qu'ils montrent ou font a changé (`dessin`).
  const dessiner = (bloc, dessin, enfants) => {
    if (bloc.dessin === dessin) return;
    bloc.dessin = dessin;
    bloc.replaceChildren(...enfants());
  };
  const texte = () => zone.value;
  const ajuster = () => {
    if (!zone.isConnected) return;
    zone.style.height = "auto";
    // Hauteur maximale de la feuille de style (bornée par la hauteur de l'écran) : le fil garde la place.
    const max = parseFloat(getComputedStyle(zone).maxHeight) || 220;
    zone.style.height = `${hauteurChamp(zone.scrollHeight + 2, { max })}px`;
  };
  s.ajuster = ajuster;
  // Ce qui bloque l'envoi et la copie : ce que l'IA a signalé dans sa réponse, ce que whatsapp-envoi a refusé.
  const reste = () => {
    const ctx = s.ctx;
    if (!ctx) return [];
    const p = s.mode === "preparee" ? ctx.p : null;
    const duServeur = resteBloque(texte(), aRetirer.get(p ? p.id : `libre:${id}`) || {});
    return [...new Set([...(p ? resteBloque(texte(), bloquantsReponse(p.avertissements)) : []), ...duServeur])];
  };
  s.majBoutons = () => {
    const ctx = s.ctx;
    if (!ctx) return;
    const { c: conv, f, lecture } = ctx;
    const p = s.mode === "preparee" ? ctx.p : null;
    const sansTexte = !texte().trim();
    // Une pièce jointe part seule : le champ vide n'empêche pas l'envoi. Sa légende tient en 1 024 octets.
    const piece = s.mode === "libre" ? s.piece : null;
    const vide = sansTexte && !piece;
    const legendeLongue = !!piece && legendeTropLongue(texte());
    const r = reste();
    const incertain = !!p && envoisIncertains.has(p.id);
    alerte.hidden = !r.length;
    alerte.textContent = !r.length ? "" : r.includes(CONTROLE_IMPOSSIBLE) ? tr("Les nets n'ont pas pu être relus pour contrôler la réponse : elle ne se copie pas. Préparez-la de nouveau.") : ctx.masques ? tr("Un montant ou un nom interne est dans la réponse : à retirer avant de copier.") : tr("À retirer avant d'envoyer : {liste}. Ces chiffres et ces noms ne vont jamais au client.", { liste: r.map((x) => (x === MONTANT_MASQUE ? tr("un montant égal à un net interne") : x)).join(", ") });
    if (legendeLongue && !r.length) ((alerte.hidden = false), (alerte.textContent = tr(ERREURS_PIECE.legende_trop_longue)));
    // Un message type inséré garde ses {variables} inconnues : il ne part pas tant qu'elles restent.
    const aCompleter = variablesRestantes(texte());
    if (aCompleter.length && !r.length && !legendeLongue) ((alerte.hidden = false), (alerte.textContent = tr("À compléter avant d'envoyer : {liste}.", { liste: aCompleter.map((x) => `{${x}}`).join(", ") })));
    envoyerBouton.disabled = lecture || vide || legendeLongue || aCompleter.length > 0 || !f.ouverte || r.length > 0 || incertain || s.envoiEnCours;
    // Trombone : message libre, fenêtre ouverte, quelqu'un qui écrit ; éteint pendant un envoi.
    joindreBouton.hidden = lecture || s.mode !== "libre" || !f.ouverte || !etat.store.whatsappEnvoyerPiece;
    joindreBouton.disabled = s.envoiEnCours;
    pourquoi.textContent = incertain ? tr(erreurEnvoi("verifier_whatsapp")) : "";
    pourquoi.hidden = !pourquoi.textContent;
    copierBouton.disabled = sansTexte || r.length > 0;
    const lien = lienWhatsApp(conv.telephone, sansTexte || r.length ? "" : texte());
    ouvrirLien.hidden = !lien;
    if (lien) ouvrirLien.setAttribute("href", lien);
    // WA-19 : champ vide ou contenu interne, le lien ne part pas plus que Copier et Envoyer.
    ouvrirLien.setAttribute("aria-disabled", sansTexte || r.length > 0 ? "true" : "false");
    // Fenêtre fermée : « Ouvrir dans WhatsApp » est l'issue, toujours là. Sinon seulement avec une réponse préparée.
    ouvrirLien.classList.toggle("garde", !f.ouverte);
    if (!f.ouverte && lien) ouvrirLien.setAttribute("aria-disabled", "false");
    copierBouton.hidden = s.mode !== "preparee";
    ouvrirLien.hidden = !lien || (s.mode !== "preparee" && f.ouverte);
    // Fenêtre fermée et rien de préparé : « Ouvrir dans WhatsApp » prend la place d'Envoyer, à côté du champ éteint.
    const issue = !f.ouverte && s.mode === "libre" && !lecture;
    envoyerBouton.hidden = lecture || issue;
    if (issue && ouvrirLien.parentNode !== ligne) ligne.append(ouvrirLien);
    else if (!issue && ouvrirLien.parentNode !== outils) outils.insertBefore(ouvrirLien, morceaux);
    const m = s.mode === "preparee" ? morceauxReponse(texte()) : [];
    morceaux.hidden = m.length < 2;
    dessiner(morceaux, JSON.stringify([langueActive(), m]), () => (m.length < 2 ? [] : [h("span", { class: "wa-note" }, tr("{n} messages courts", { n: m.length })), ...m.map((x, i) => h("button", { class: "lien", type: "button", onclick: (e) => copierFait(e.currentTarget, x) }, tr("Copier le {n}", { n: i + 1 })))]));
    // « Préparer une réponse » : champ vide, client qui attend, IA permise pour ce contact, aucune réponse en route.
    preparerBouton.hidden = !ctx.preparable || s.mode !== "libre" || !vide;
    const enRoute = preparationsDemandees.has(id) || (ctx.p && ctx.p.statut === "en_cours");
    preparerBouton.disabled = enRoute;
    const libelle = enRoute ? tr("Préparation…") : tr("Préparer une réponse");
    dessiner(preparerBouton, libelle, () => [enRoute ? h("span", { class: "agent-point", "aria-hidden": "true" }) : icone("etincelle", 18), h("span", null, libelle)]);
    gestes.hidden = !gestes.childElementCount;
    outils.hidden = [preparerBouton, copierBouton, ouvrirLien, morceaux].every((b) => b.hidden);
    // Rechargement retenu seulement pour une réponse préparée retouchée (son texte ne vit qu'en mémoire) ; le brouillon libre est gardé dans
    // l'onglet (sessionStorage) et survit au rechargement.
    zone.toggleAttribute("data-brouillon", !!p && brouillons.has(p.id));
  };

  zone.addEventListener("input", () => {
    if (s.mode === "preparee" && s.ctx && s.ctx.p) {
      const p = s.ctx.p;
      if (zone.value !== (p.texte || "")) brouillons.set(p.id, zone.value);
      else brouillons.delete(p.id);
    } else libres.garder(id, zone.value);
    synchro.frappe(id, s.mode === "preparee" && s.ctx && s.ctx.p ? s.ctx.p.id : null, zone.value);
    ajuster();
    s.majBoutons();
    if (s.majReponses) s.majReponses();
  });
  // ---- Réponses enregistrées (lot C, point 1) : « / » au début d'un mot ----
  s.rep = { ouvert: false, items: [], index: 0, decl: null, langue: null };
  const fermerReponses = () => {
    s.rep.ouvert = false;
    reponsesBloc.hidden = true;
    reponsesBloc.replaceChildren();
    zone.removeAttribute("aria-activedescendant");
    zone.setAttribute("aria-expanded", "false");
  };
  const choisirReponse = (m) => {
    const ctx = s.ctx;
    if (!ctx || !s.rep.decl) return;
    const c = ctx.c;
    const client = clientDe(c);
    const nom = client ? nomClient(client) : c.nom || "";
    const corps = remplirGabarit(m.corps, { ...coordonnees(reglagesDe(c.entite_id || etat.entiteId)), client: nom, prenom: (client && client.prenom) || String(nom).split(" ")[0] || "", entreprise: (entite(c.entite_id) || {}).nom || "" });
    const r = inserer(zone.value, s.rep.decl, corps);
    zone.value = r.texte;
    zone.setSelectionRange(r.curseur, r.curseur);
    fermerReponses();
    zone.dispatchEvent(new Event("input", { bubbles: true }));
    zone.focus();
  };
  const dessinerReponses = () => {
    const ctx = s.ctx;
    const tous = ctx ? reglagesDe(ctx.c.entite_id || etat.entiteId).messages || [] : [];
    const langues = languesDisponibles(tous);
    const langue = s.rep.langue || (ctx && ctx.p && ctx.p.langue) || langueClient(reglagesDe((ctx && ctx.c.entite_id) || etat.entiteId));
    s.rep.items = reponsesProposees(tous, { langue: langues.includes(langue) ? langue : "", requete: s.rep.decl ? s.rep.decl.requete : "" });
    if (s.rep.index >= s.rep.items.length) s.rep.index = 0;
    const puce = (code) => h("button", { class: `puce${code === langue ? " active" : ""}`, type: "button", "aria-pressed": String(code === langue), onmousedown: (e) => e.preventDefault(), onclick: () => ((s.rep.langue = code), dessinerReponses()) }, code.toUpperCase());
    const liste = h(
      "ul",
      { class: "wa-reponses-liste", role: "listbox", id: `wa-reponses-${id}`, "aria-label": tr("Réponses enregistrées") },
      ...s.rep.items.map((m, i) =>
        h("li", { id: `wa-reponse-${id}-${i}`, role: "option", "aria-selected": String(i === s.rep.index), class: i === s.rep.index ? "active" : "", onmousedown: (e) => e.preventDefault(), onclick: () => choisirReponse(m) }, h("strong", null, m.titre || tr("Message")), h("span", null, String(m.corps).replace(/\s+/g, " ").slice(0, 110)))
      )
    );
    reponsesBloc.replaceChildren(
      h("div", { class: "wa-reponses-tete" }, h("span", null, tr("Réponses enregistrées")), langues.length > 1 ? h("span", { class: "wa-reponses-langues" }, ...langues.map(puce)) : null),
      s.rep.items.length ? liste : h("p", { class: "aide" }, tous.length ? tr("Aucun message type ne correspond.") : tr("Aucun message type pour cette entreprise.")),
      estAdmin() ? h("a", { class: "lien wa-reponses-gerer", href: "#/messages" }, tr("Gérer les messages types")) : null
    );
    reponsesBloc.hidden = false;
    zone.setAttribute("aria-expanded", "true");
    zone.setAttribute("aria-controls", `wa-reponses-${id}`);
    if (s.rep.items.length) zone.setAttribute("aria-activedescendant", `wa-reponse-${id}-${s.rep.index}`);
    else zone.removeAttribute("aria-activedescendant");
  };
  const majReponses = () => {
    if (s.mode !== "libre" || zone.disabled || zone.readOnly) return s.rep.ouvert && fermerReponses();
    const d = declencheur(zone.value, zone.selectionStart);
    if (!d) return s.rep.ouvert && fermerReponses();
    if (!s.rep.ouvert || !s.rep.decl || s.rep.decl.requete !== d.requete) s.rep.index = 0;
    s.rep.decl = d;
    s.rep.ouvert = true;
    dessinerReponses();
  };
  s.majReponses = majReponses;
  zone.setAttribute("aria-autocomplete", "list");
  zone.setAttribute("aria-expanded", "false");
  zone.addEventListener("keydown", (e) => {
    if (!s.rep.ouvert || e.isComposing) return;
    const n = s.rep.items.length;
    const stop = () => (e.preventDefault(), e.stopImmediatePropagation());
    if (e.key === "Escape") return void (stop(), fermerReponses());
    if (!n) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") return void (stop(), (s.rep.index = (s.rep.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n), dessinerReponses());
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") return void (stop(), choisirReponse(s.rep.items[s.rep.index]));
  });
  zone.addEventListener("keyup", (e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && majReponses());
  zone.addEventListener("click", () => majReponses());
  zone.addEventListener("blur", () => setTimeout(() => document.activeElement !== zone && s.rep.ouvert && fermerReponses(), 150));

  // Coller une image (capture d'écran, photo copiée) : elle devient la pièce jointe ; le texte collé reste du texte.
  zone.addEventListener("paste", (e) => {
    const { fichier, ignores } = premierFichier(e.clipboardData && e.clipboardData.files);
    if (!fichier || s.mode !== "libre" || joindreBouton.hidden) return;
    e.preventDefault();
    void s.poserPiece(fichier, { ignores });
  });
  joindreBouton.addEventListener("click", () => selecteurFichier.click());
  selecteurFichier.addEventListener("change", () => {
    const { fichier, ignores } = premierFichier(selecteurFichier.files);
    selecteurFichier.value = "";
    if (fichier) void s.poserPiece(fichier, { ignores });
  });
  zone.addEventListener("keydown", (e) => {
    if (!toucheEnvoie(e, { tactile: tactile() })) return;
    e.preventDefault();
    if (!envoyerBouton.disabled) envoyerBouton.click();
  });
  envoyerBouton.addEventListener("click", () => {
    const ctx = s.ctx;
    if (!ctx) return;
    void envoyer(ctx.c, s.mode === "preparee" ? ctx.p : null, zone, envoyerBouton, s.majBoutons, s);
  });
  preparerBouton.addEventListener("click", () => s.ctx && preparer(s.ctx.c, preparerBouton));
  copierBouton.addEventListener("click", (e) => s.ctx && s.ctx.p && copier(s.ctx.c, s.ctx.p, zone, e.currentTarget));
  ouvrirLien.addEventListener("click", (e) => {
    if (ouvrirLien.getAttribute("aria-disabled") === "true") return e.preventDefault();
    const ctx = s.ctx;
    // Comme Copier : une réponse remplacée entre-temps (le client a réécrit) ne part pas sans le dire.
    if (ctx && s.mode === "preparee" && ctx.p && !toujoursCourante(ctx.c, ctx.p)) {
      e.preventDefault();
      toast(tr("Cette réponse n'est plus la dernière préparée. Rien n'a été copié."), true);
      return rafraichir();
    }
    if (texte().trim() && navigator.clipboard) navigator.clipboard.writeText(texte()).catch(() => {});
  });
  // Le champ suit sa largeur (rotation, colonne qui change) : sa hauteur se recalcule.
  if (typeof ResizeObserver === "function") {
    let largeur = 0;
    new ResizeObserver(() => {
      const l = Math.round(zone.getBoundingClientRect().width);
      if (l && l !== largeur) ((largeur = l), ajuster());
    }).observe(zone);
  }

  // La pièce montrée au-dessus du champ : vignette ou icône, nom, poids, « Retirer ».
  const dessinerPiece = () => {
    const pc = s.piece;
    pieceBloc.hidden = !pc;
    if (!pc) return pieceBloc.replaceChildren();
    const retirer = h("button", { class: "lien wa-jointe-retirer", type: "button", "aria-label": tr("Retirer {nom}", { nom: pc.nom }), title: tr("Retirer") }, icone("fermer", 18));
    retirer.addEventListener("click", () => {
      s.retirerPiece();
      zone.focus();
    });
    pieceBloc.replaceChildren(
      pc.genre === "image" && pc.apercu ? h("img", { class: "wa-jointe-vignette", src: pc.apercu, alt: "" }) : h("span", { class: "wa-jointe-icone", "aria-hidden": "true" }, icone("trombone", 20)),
      h("span", { class: "wa-jointe-texte" }, h("strong", null, pc.nom), h("span", { class: "wa-jointe-alerte" }, tr("Gestion ne lit pas l'intérieur du fichier : vérifiez qu'il ne montre ni prix net ni commission.")), h("span", { class: "wa-note" }, `${pc.genre === "image" ? tr("Photo") : tr("Document")} · ${tailleLisible(pc.fichier.size, langueActive())}`, " · ", explication("piece-legende", tr("le texte du champ sera sa légende"), { classe: "wa-note" }))),
      retirer
    );
  };
  s.poserPiece = async (fichier, { ignores = 0 } = {}) => {
    if (s.envoiEnCours) return;
    const n = natureFichier(fichier);
    if (n.erreur) return void toast(tr(ERREURS_PIECE[n.erreur]), true);
    let f = fichier;
    let dims = {};
    if (n.genre === "image") {
      try {
        const r = await preparerPhoto(fichier, n);
        f = r.fichier;
        dims = { largeur: r.largeur, hauteur: r.hauteur };
      } catch {
        return void toast(tr(ERREURS_PIECE.image_invalide), true);
      }
    }
    s.retirerPiece();
    s.piece = { fichier: f, genre: n.genre, nom: f.name || (n.genre === "image" ? "photo.jpg" : "document"), apercu: n.genre === "image" && typeof URL !== "undefined" ? URL.createObjectURL(f) : null, envoiId: nouvelEnvoiId(), ...dims };
    dessinerPiece();
    s.majBoutons();
    if (ignores) toast(tr("Une pièce par message : seule la première est jointe."));
    zone.focus();
  };
  // Retirée du champ. `garderApercu` : la bulle « envoi… » l'affiche encore, le lien local est libéré plus tard.
  s.retirerPiece = ({ garderApercu = false } = {}) => {
    const pc = s.piece;
    s.piece = null;
    if (pc && pc.apercu && !garderApercu) URL.revokeObjectURL(pc.apercu);
    if (pc && pc.apercu && garderApercu) setTimeout(() => URL.revokeObjectURL(pc.apercu), 120000);
    dessinerPiece();
    s.majBoutons();
  };
  // Rien n'est parti : la pièce revient dans le champ, avec le même identifiant d'envoi (un renvoi ne fait partir qu'un message).
  s.remettrePiece = (pc) => {
    if (!pc || s.piece) return;
    s.piece = { ...pc, apercu: pc.genre === "image" && typeof URL !== "undefined" ? URL.createObjectURL(pc.fichier) : null };
    dessinerPiece();
    s.majBoutons();
  };
  s.dessinerPiece = dessinerPiece;
  s.vider = () => {
    zone.value = "";
    ajuster();
  };
  // Une version écrite sur un autre appareil (synchro des brouillons, jamais sous les doigts) : le champ la prend sur place.
  s.appliquer = (valeur) => {
    if (zone.value === valeur) return;
    zone.value = valeur;
    ajuster();
    s.majBoutons();
  };
  // R371-10 : le texte de cet appareil, remplacé par une version tapée plus tard ailleurs, reste à un geste. Le remettre en fait la version
  // la plus récente (nouvelle frappe).
  s.proposerTexte = (texte) => {
    if (!String(texte || "").trim() || texte === zone.value) return;
    autreAppareil.replaceChildren(
      tr("Ce brouillon a été modifié sur un autre appareil."),
      " ",
      h("button", { class: "lien", type: "button", onclick: () => {
        autreAppareil.hidden = true;
        zone.value = texte;
        zone.dispatchEvent(new Event("input"));
        zone.focus();
      } }, tr("Remettre le texte de cet appareil"))
    );
    autreAppareil.hidden = false;
  };
  zone.addEventListener("input", () => {
    if (!autreAppareil.hidden && document.activeElement === zone) autreAppareil.hidden = true;
  });
  s.remettre = (valeur) => {
    if (zone.value.trim()) return;
    zone.value = valeur;
    ajuster();
  };

  // Appelé à chaque rendu de l'écran avec ce qu'il montre : la réponse préparée à faire, la fenêtre, le contact.
  s.maj = ({ c: conv, p, messages, lecture }) => {
    const f = etatFenetre(messages);
    const dernier = messages.length ? messages[messages.length - 1] : null;
    const aFaire = propositionAFaire(p) ? p : null;
    if (p && ["en_cours", "a_faire", "echec"].includes(p.statut) && preparationsDemandees.has(id)) (clearTimeout(preparationsDemandees.get(id)), preparationsDemandees.delete(id));
    const choix = modeSaisie({ proposition: aFaire, brouillonLibre: (s.mode === "libre" ? zone.value : libres.texte(id)) || (s.piece ? "\u00a0" : ""), choisie: choisies.get(id) });
    const filtre = lecture && aFaire ? avertissementsVisibles(aFaire.avertissements || [], permissionsDe(aFaire.entite_id || conv.entite_id)) : { visibles: (aFaire && aFaire.avertissements) || [], masques: 0 };
    s.ctx = {
      c: conv,
      p: aFaire || p,
      f,
      lecture,
      masques: filtre.masques,
      preparable: !lecture && reponsesDe(conv) !== "jamais" && !!dernier && dernier.sens === "entrant" && !!etat.store.whatsappPreparer && etat.brut.whatsapp_propositions_disponible !== false && !aFaire,
    };
    // Changement de mode ou d'une réponse préparée à une autre : le texte du champ suit. Sinon on n'y touche pas (frappe en cours).
    const propId = choix.mode === "preparee" ? aFaire.id : null;
    if (choix.mode !== s.mode || propId !== s.propId) {
      if (choix.mode === "preparee") {
        zone.value = brouillons.has(aFaire.id) ? brouillons.get(aFaire.id) : aFaire.texte || "";
        zone.setAttribute("lang", aFaire.langue || "en");
        zone.setAttribute("aria-label", tr("Réponse préparée"));
      } else {
        zone.value = libres.texte(id);
        zone.removeAttribute("lang");
        zone.setAttribute("aria-label", tr("Message"));
      }
      s.mode = choix.mode;
      s.propId = propId;
      requestAnimationFrame(ajuster);
    }
    noeud.classList.toggle("preparee", s.mode === "preparee");
    // Réponse arrivée pendant que la personne écrit autre chose : proposée, jamais imposée.
    prete.hidden = !choix.prete;
    if (choix.prete)
      dessiner(prete, `${langueActive()} ${aFaire.id}`, () => [
        icone("etincelle", 16),
        h("span", null, tr("Une réponse préparée est prête.")),
        h("button", { class: "lien", type: "button", onclick: () => (choisies.set(id, aFaire.id), rafraichir()) }, tr("La mettre dans le champ")),
      ]);
    // En-tête de la réponse préparée : badge, langue, entreprise, puis « Marquer traitée » et « Ignorer ».
    if (s.mode === "preparee") {
      const pour = aFaire.entite_id && aFaire.entite_id !== conv.entite_id ? entite(aFaire.entite_id) : null;
      const dessin = JSON.stringify([langueActive(), aFaire.id, aFaire.texte, aFaire.langue, pour && pour.nom, lecture]);
      if (gestes.dessin !== dessin) {
        const traiteeB = h("button", { class: "lien", type: "button" }, tr("Marquer traitée"));
        const ignorerB = h("button", { class: "lien", type: "button" }, tr("Ignorer"));
        traiteeB.addEventListener("click", () => traiter(aFaire, "traitee", [traiteeB, ignorerB]));
        ignorerB.addEventListener("click", () => ignorer(conv, aFaire, s));
        gestes.replaceChildren(...(lecture ? [] : [traiteeB, ignorerB]));
        gestes.dessin = dessin;
      }
      dessiner(tete, dessin, () => [
        h("span", { class: "wa-saisie-badge", ...(pour ? { title: tr("préparée pour {nom}", { nom: pour.nom }) } : {}) }, icone("etincelle", 16), tr("Réponse préparée"), pour ? h("span", { class: "visuellement-cache" }, ` (${tr("préparée pour {nom}", { nom: pour.nom })})`) : null),
        aFaire.langue ? h("span", { class: "tag" }, aFaire.langue.toUpperCase()) : null,
        pour ? h("span", { class: "wa-pour", title: tr("préparée pour {nom}", { nom: pour.nom }) }, tr("préparée pour {nom}", { nom: pour.nom })) : null,
        gestes,
      ].filter(Boolean));
      const liste = avertissements({ ...aFaire, avertissements: filtre.visibles });
      avs.hidden = !liste.length;
      avs.replaceChildren(...liste.map((a) => h("li", { class: a.niveau }, icone(a.niveau === "alerte" ? "alerte" : "coche", 16), h("span", null, tr(a.texte, a.vars)))));
    } else {
      dessiner(tete, "", () => []);
      gestes.replaceChildren();
      gestes.dessin = "";
      avs.hidden = true;
      avs.replaceChildren();
    }
    tete.hidden = s.mode !== "preparee";
    // Fenêtre de 24 h : fermée, le champ libre reste visible mais éteint, avec la raison et l'issue ; moins de 3 h, le temps qui reste.
    const ferme = !f.ouverte;
    // Lecture seule (réponse d'une autre entreprise) : le texte se lit et se copie, rien ne s'envoie.
    zone.disabled = !lecture && ferme && s.mode === "libre";
    zone.readOnly = lecture;
    zone.setAttribute("placeholder", ferme ? tr("Fenêtre de 24 h fermée") : tr("Écrire un message"));
    fenetreNote.className = `wa-saisie-fenetre${ferme ? " fermee" : ""}`;
    fenetreNote.hidden = !(ferme || f.bientot);
    fenetreNote.replaceChildren(
      ...(ferme
        ? [icone("horloge", 16), h("span", null, f.jamais ? tr("Le client n'a encore rien écrit : seule l'app WhatsApp peut lui écrire.") : tr("Plus de 24 h depuis son dernier message : seule l'app WhatsApp peut lui écrire."))]
        : f.bientot
          ? [icone("horloge", 16), h("span", null, tr("Encore {h} h {min} pour répondre depuis Gestion (fenêtre de 24 h).", { h: f.heures, min: String(f.minutes).padStart(2, "0") }))]
          : [])
    );
    s.majBoutons();
  };
  saisies.set(id, s);
  // 15 champs au plus en mémoire (comme les fils) : les plus anciens, hors écran, sont oubliés (leur brouillon reste dans l'onglet).
  for (const [cle, x] of saisies) if (saisies.size > 15 && !x.noeud.isConnected && cle !== id) saisies.delete(cle);
  return s;
}

// « Ignorer » (WA-02) : confirmé seulement si le texte a été retouché ; rien n'est écrit pendant ANNULER_IGNORER_MS, « Annuler » rend la
// réponse telle quelle (texte retouché compris). Le champ revient au message libre, « Préparer une réponse » est de nouveau proposé.
async function ignorer(c, p, s) {
  if (ignoresEnAttente.has(p.id)) return;
  const texte = s.zone.value;
  if (ignorerDemandeConfirmation(texte, p.texte) && !(await confirmer(tr("Ignorer cette réponse préparée ? Vos retouches seront perdues."), tr("Ignorer")))) return;
  const garde = brouillons.get(p.id);
  const ecrire = async () => {
    ignoresEnAttente.delete(p.id);
    try {
      await modifier("whatsapp_propositions", p.id, { statut: "ignoree" });
      brouillons.delete(p.id);
    } catch (err) {
      let relue = null;
      try {
        relue = await etat.store.whatsappProposition(p.id);
      } catch {
        // relecture impossible : le message d'origine reste le plus juste
      }
      if (!relue || relue.statut === "a_faire") toast(err.message, true);
    }
    rafraichir();
  };
  ignoresEnAttente.set(p.id, setTimeout(ecrire, ANNULER_IGNORER_MS));
  choisies.delete(c.id);
  rafraichir();
  toast(tr("Réponse préparée ignorée."), false, {
    action: tr("Annuler"),
    faire: () => {
      if (!ignoresEnAttente.has(p.id)) return;
      clearTimeout(ignoresEnAttente.get(p.id));
      ignoresEnAttente.delete(p.id);
      if (garde !== undefined) brouillons.set(p.id, garde);
      choisies.set(c.id, p.id);
      rafraichir();
    },
  });
}

// Les messages d'une conversation, lus avec la session de la personne. Le message cité par l'adresse est chargé même s'il est ancien (PR B).
async function lireMessages(id) {
  try {
    return { messages: await etat.store.whatsappMessages(id, { inclure: messageCible(lireAdresse(location.hash)) }), erreur: null };
  } catch (err) {
    return { messages: [], erreur: err };
  }
}
const cleBloc = (n, valeur) => (n && n.nodeType === 1 ? ((n.dataset.cle = valeur), n) : n);
// Les fils récemment ouverts (passer d'une conversation à l'autre sans attendre) et celui de la conversation affichée.
const fils = cacheFils();
let filAffiche = null;
// Tout ce que l'écran garde en mémoire appartient à la personne connectée : une autre session dans le même onglet (déconnexion sans
// rechargement) repart de zéro, sans fil, brouillon ni réponse dépliée de la précédente.
let sessionVue = null;
function garderSession() {
  const id = etat.session ? etat.session.id : null;
  if (id === sessionVue) return;
  sessionVue = id;
  synchro.arreter();
  synchro = nouvelleSynchro();
  if (id) void synchro.demarrer();
  notesParConv.clear();
  notesDisponibles = null;
  equipeWhatsApp = null;
  if (id) void chargerEquipe();
  if (id) ecouterNotes();
  else if (arretNotes) (arretNotes(), (arretNotes = null));
  fils.vider();
  filAffiche = null;
  brouillons.clear();
  textesEnvoyes.clear();
  envoisIncertains.clear();
  aRetirer.clear();
  ancresFenetre.clear();
  debutAtteint.clear();
}

// Ancre de la fenêtre de messages, par conversation (fenetreMessages) : la date du plus ancien montré ; recule quand Nani remonte.
const ancresFenetre = new Map();
// Plus de 300 messages montrés alors que Nani est en bas : l'ancre revient aux 150 derniers. Rend vrai si elle a bougé.
function reduireFenetre(id, messages) {
  const { debut } = fenetreMessages(messages, { depuis: ancresFenetre.get(id) || "" });
  if (messages.length - debut <= 2 * FENETRE_MESSAGES) return false;
  ancresFenetre.set(id, messages[messages.length - FENETRE_MESSAGES].envoye_le);
  return true;
}
// Conversations dont le tout premier message est en mémoire : plus rien à demander à la base vers le passé.
const debutAtteint = new Set();
// Au-delà de ce qui est en mémoire (500 derniers, puis pages de 150), la page précédente est lue à la base par curseur (envoye_le < le plus
// ancien en mémoire, date puis identifiant : R371-03), fusionnée, puis la fenêtre s'agrandit ; la lecture reste au même endroit.
async function pagePrecedente(c, deja) {
  if (debutAtteint.has(c.id) || deja.length < 500 || !filAffiche || filAffiche.id !== c.id) return false;
  const plusAncien = filAffiche.messages.find((m) => !estLocal(m));
  if (!plusAncien) return false;
  const lus = await etat.store.whatsappMessages(c.id, { avant: curseurDe(plusAncien), limite: FENETRE_MESSAGES });
  if (lus.length < FENETRE_MESSAGES) debutAtteint.add(c.id);
  if (!filAffiche || filAffiche.id !== c.id) return false;
  filAffiche = { id: c.id, messages: fusionnerMessages(filAffiche.messages, { relus: lus }) };
  fils.garder(c.id, filAffiche.messages);
  return lus.length > 0;
}
function plusAnciens(c, messages, debut) {
  const bouton = h("button", { class: "lien wa-plus-anciens", type: "button", "data-cle": "plus-anciens" }, tr("Messages plus anciens"));
  const charger = async () => {
    if (bouton.disabled) return;
    bouton.disabled = true;
    try {
      // Rien de caché en mémoire : la page précédente vient de la base.
      if (debut === 0 && !(await pagePrecedente(c, messages))) return void rafraichir();
    } catch (err) {
      bouton.disabled = false;
      return void toast(tr("Les messages plus anciens n'ont pas pu être lus ({message})", { message: err.message }), true);
    }
    // L'ancre recule de 150 messages dans ce qui est maintenant en mémoire.
    const tous = filAffiche && filAffiche.id === c.id ? filAffiche.messages : messages;
    const ancre = Date.parse(ancresFenetre.get(c.id) || "") || 0;
    const i = Math.max(0, tous.findIndex((m) => Date.parse(m.envoye_le) >= ancre) - FENETRE_MESSAGES);
    if (tous[i]) ancresFenetre.set(c.id, tous[i].envoye_le);
    rafraichir();
  };
  bouton.addEventListener("click", charger);
  // Arrivé en haut du fil, la suite se charge seule ; la lecture reste au même endroit (actualiserWhatsApp tient le repère).
  if (typeof IntersectionObserver === "function") {
    const io = new IntersectionObserver((e) => {
      if (!bouton.isConnected) return io.disconnect();
      if (e.some((x) => x.isIntersecting) && suiviFil && !suiviFil.ctrl.colle) (io.disconnect(), charger());
    });
    requestAnimationFrame(() => bouton.isConnected && io.observe(bouton));
  }
  return bouton;
}

function fil(c, prop, messages, erreur, chargement = false) {
  // Longue conversation : seulement la fin, le reste en remontant (fenetreMessages).
  const fenetreVue = fenetreMessages(messages, { cible: messageCible(lireAdresse(location.hash)), depuis: ancresFenetre.get(c.id) || "" });
  const { debut } = fenetreVue;
  if (!chargement && fenetreVue.depuis) ancresFenetre.set(c.id, fenetreVue.depuis);
  // Les notes internes de la période affichée, rangées avec les messages (lot C, point 4).
  const premierAffiche = messages[debut] ? messages[debut].envoye_le : "";
  const notesIci = (notesParConv.get(c.id) || []).filter((n) => !debut || n.cree_le >= premierAffiche).map((n) => ({ id: `note:${n.id}`, envoye_le: n.cree_le, type: "note", note: n }));
  const jours = grouperParJour([...messages.slice(debut), ...notesIci]);
  lectureSeule = !peutEcrire(c);
  // La bulle posée au toucher de « Envoyer » n'est pas encore en base : ni « à vérifier », ni minuterie pour elle.
  const enBase = messages.filter((m) => !estLocal(m));
  const doute = envoiEnDoute(enBase);
  // Un envoi qui passera « à vérifier » (30 s) ou « expiré » (5 min) : l'écran se met à jour à ce moment-là, une seule minuterie à la fois.
  clearTimeout(minuterieEnvoi);
  const delai = prochainChangement(enBase);
  if (delai !== null) minuterieEnvoi = setTimeout(() => /^#\/whatsapp/.test(location.hash) && rafraichir(), delai);
  const noeud = h(
    "section",
    { class: "wa-fil", "aria-label": tr("Conversation") },
    enTete(c, prop),
    h(
      "div",
      { class: "wa-messages" },
      // Lecture ratée (réseau, délai) : le message et de quoi relire, sans recharger la page.
      erreur ? h("div", { class: "wa-erreur-fil", role: "alert", "data-cle": "erreur" }, h("p", { class: "agent-erreur" }, tr("Les messages n'ont pas pu être lus ({message})", { message: erreur.message })), h("button", { class: "secondaire petit", type: "button", onclick: (e) => ((e.currentTarget.disabled = true), rafraichir({ tout: true })) }, tr("Réessayer"))) : null,
      // Jamais lue : un squelette à la place des bulles, le temps de la réponse (l'en-tête est déjà là).
      chargement ? h("div", { class: "wa-squelette", "data-cle": "chargement" }, squelette(5, { cartes: false })) : null,
      !erreur && !chargement && !messages.length ? h("p", { class: "aide" }, tr("Aucun message gardé pour cette conversation.")) : null,
      !chargement && (debut > 0 || (messages.filter((m) => !estLocal(m)).length >= 500 && !debutAtteint.has(c.id))) ? plusAnciens(c, messages, debut) : null,
      jours.map((g) => h("div", { class: "wa-jour", "data-jour": g.jour }, h("p", { class: "wa-jour-titre" }, h("span", null, libelleJour(g.jour))), g.messages.map((x) => (x.type === "note" && x.note ? bulleNote(x.note) : bulle(x))))),
      lignesTaches(c),
      cartePaiement(c),
      lier(cartePret(c, { lectureSeule, creerDossier: creerPret(c, prop), peutRelierDans: (id) => entitesWhatsApp().some((e) => e.id === id), rafraichir }), { proposition: idDe(prop) })
    ),
    // Le message automatique de nuit (migration 132) n'est pas une réponse : « Préparer une réponse » reste là au matin.
    // Des clés fixes (views/whatsapp-sur-place.mjs) : la carte reste « la réponse » quelle que soit sa forme, et celle qui a le focus est
    // remplacée sur place une fois le focus parti, jamais doublée.
    cleBloc(doute ? carteVerifier(c, doute) : null, "verifier"),
    chargement ? null : cleBloc(carteProposition(c, prop, enBase.filter((m) => !m.automatique)), "proposition"),
    // Le champ de saisie (WA-01) : pour qui peut écrire, toujours là sous le fil, jamais refait.
    chargement || (lectureSeule && !propositionAFaire(prop)) ? null : placeSaisie(c, { c, p: prop, messages: enBase.filter((m) => !m.automatique), lecture: lectureSeule }),
    // Sous 1280 px, la fiche ouverte couvre le fil : un toucher à côté la ferme.
    h("div", { class: "wa-fiche-voile", "data-cle": "voile", "aria-hidden": "true", onclick: () => basculerFiche(false) })
  );
  majClassesFiche(noeud);
  noeud.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !ficheLarge() && ficheOuvertePetit && e.target.closest && e.target.closest(".wa-fiche")) (e.stopPropagation(), basculerFiche(false));
  });
  return noeud;
}

// Marquer lue une conversation ouverte, seulement si l'écran est vraiment sous les yeux (onglet visible). Au retour sur l'onglet, la
// conversation ouverte est marquée à ce moment-là. Un échec (réseau) n'empêche pas de lire : le compteur reste jusqu'à la prochaine fois.
async function marquerLue(id) {
  const c = (etat.brut.whatsapp_conversations || []).find((x) => x.id === id && nonLue(x));
  if (!c || document.visibilityState !== "visible" || abandonnerLecture.has(id)) return false;
  // Marquée non lue à la main (migration 138) : l'ouvrir enlève la marque pour toute l'équipe, par la fonction de la base.
  if (c.non_lu_manuel && peutEcrire(c) && etat.store.whatsappMarquer) {
    c.non_lu_manuel = false;
    c.non_lus = 0;
    etat.store.whatsappMarquer(c.id, "non_lu", false).catch((err) => console.warn(err));
    return true;
  }
  // Une conversation d'une entreprise que la personne n'administre pas reste non lue (lecture seule, migration 63).
  if (!peutEcrire(c)) return false;
  // Tout de suite à l'écran (29.11.2026) : ouvrir une conversation n'attend plus l'écriture pour se dessiner ; la pastille et le badge tombent
  // aussitôt. Une écriture refusée remet le compteur.
  const avant = c.non_lus;
  c.non_lus = 0;
  try {
    await modifier("whatsapp_conversations", c.id, { non_lus: 0 });
    return true;
  } catch (err) {
    console.warn(err);
    if (c.non_lus === 0) c.non_lus = avant;
    return false;
  }
}
// Ce que l'écran montre de la conversation ouverte (dernier message), gardé à chaque rendu.
let affiche = null;
// « Lu » suit l'état, jamais un délai (29.11.2026) : la conversation est marquée lue quand l'onglet est visible ET que Nani voit le bas du fil
// (ouverture, message reçu en bas, retour en bas à la main, retour sur l'onglet en bas). Lire plus haut ne marque rien. Avant : un écouteur
// « visibilitychange » à part attendait 1,5 s puis marquait, en plus des relectures du retour (trois chemins concurrents).
function suivreLecture(zone, id) {
  let prevu = false;
  const retirer = () => {
    zone.removeEventListener("scroll", surDefilement);
    window.removeEventListener("scroll", surDefilement);
  };
  const verifier = () => {
    prevu = false;
    if (!zone.isConnected) return retirer();
    if (document.visibilityState !== "visible" || !suiviFil || suiviFil.zone !== zone || !suiviFil.ctrl.colle) return;
    const c = (etat.brut.whatsapp_conversations || []).find((x) => x.id === id);
    if (c && nonLue(c)) marquerLue(id).then((ok) => ok && actualiserWhatsApp({}));
    // De retour en bas après avoir remonté loin : le fil se resserre sur les derniers messages (reduireFenetre).
    else if (filAffiche && filAffiche.id === id && reduireFenetre(id, filAffiche.messages)) actualiserWhatsApp({});
  };
  function surDefilement() {
    if (prevu) return;
    prevu = true;
    requestAnimationFrame(verifier);
  }
  zone.addEventListener("scroll", surDefilement, { passive: true });
  window.addEventListener("scroll", surDefilement, { passive: true });
  return retirer;
}

// ---- Écran -------------------------------------------------------------------------------------------------------------------------
export async function vueWhatsApp() {
  const racine = h("div", { class: "wa", "data-titre": tr("WhatsApp") });
  if (!etat.brut.whatsapp_disponible) {
    racine.append(h("h1", null, tr("WhatsApp")), h("p", { class: "bandeau-info", role: "status" }, tr("La base n'a pas encore la boîte WhatsApp (migration 58 à appliquer).")));
    racine.classList.add("wa-indisponible");
    return racine;
  }
  garderSession();
  poserClavier();
  const { conversation: idOuvert } = lireAdresse(location.hash);
  const ouvertureNeuve = changerOuverte(idOuvert);
  // L'écran tel qu'il était avant ce rendu (redessin à la même adresse) : la position de la liste et de la conversation à garder.
  const avant = document.querySelector("#principal > .wa");
  // Ouvrir la conversation la marque lue (onglet visible) : la pastille tombe tout de suite, l'écriture suit sans retenir l'affichage.
  if (idOuvert) void marquerLue(idOuvert);
  const existe = idOuvert ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === idOuvert) : null;
  // Une conversation déjà ouverte depuis le chargement de la page s'affiche tout de suite avec ses messages gardés en mémoire ; la base est
  // relue juste après et l'écran se complète sur place (passage d'une conversation à l'autre instantané).
  let lu = { messages: [], erreur: null };
  let depuisCache = false;
  let chargement = false;
  if (existe) {
    const cache = fils.lire(idOuvert);
    const cible = messageCible(lireAdresse(location.hash));
    if (cache && (!cible || cache.some((m) => m.id === cible))) ((lu = { messages: cache, erreur: null }), (depuisCache = true));
    // Message cité (lien de l'Assistant) : il faut le fil autour de lui avant de placer la lecture ; 12 s au plus.
    else if (cible) lu = await Promise.race([lireMessages(idOuvert), new Promise((ok) => setTimeout(() => ok({ messages: [], erreur: new Error(tr("La lecture a pris trop de temps")) }), DELAI_LECTURE_MS))]);
    // Sinon l'écran s'affiche tout de suite (en-tête, squelette du fil) et la lecture le complète sur place : jamais d'écran figé si le réseau
    // ne répond pas (29.11.2026).
    else (chargement = true), (depuisCache = true);
  }
  const vue = construire({ idOuvert, messages: lu.messages, erreur: lu.erreur, avant, chargement });
  if (ouvertureNeuve) {
    const placerAvant = vue.apresInsertion;
    vue.apresInsertion = () => {
      if (placerAvant) placerAvant();
      focusTitre(vue);
    };
  }
  if (depuisCache) {
    const placer = vue.apresInsertion;
    vue.apresInsertion = () => {
      if (placer) placer();
      setTimeout(() => actualiserWhatsApp({ tout: true }), 0);
    };
  }
  // Contrat de routeur (app.mjs) : des données ont changé, l'écran se met à jour sur place ; l'adresse change sur la même route, l'écran la
  // prend à son compte (autre conversation, retour à la liste) sans être refait.
  vue.actualiser = (o = {}) => actualiserWhatsApp(o);
  vue.naviguer = () => naviguerWhatsApp(vue);
  return vue;
}

// Passage d'une conversation à l'autre, retour à la liste, lien direct (29.11.2026). La liste affichée est mise à jour sur place (défilement,
// lignes inchangées, focus gardés), seul le fil change. Messages déjà en mémoire : affichés tout de suite, puis complétés. Jamais lus : l'en-tête
// tout de suite et un squelette dans le fil, remplacé sur place dès la réponse. Rend false pour laisser le routeur refaire l'écran (conversation
// introuvable, message cité hors de ce qui est en mémoire, autre session).
function naviguerWhatsApp(live) {
  // Une autre conversation : la fiche ouverte en tiroir ou en feuille se referme (la colonne des grands écrans reste comme choisie).
  ficheOuvertePetit = false;
  if (!live.isConnected || !etat.brut || !etat.brut.whatsapp_disponible || live.classList.contains("wa-indisponible")) return false;
  if ((etat.session ? etat.session.id : null) !== sessionVue) return false;
  const adresse = lireAdresse(location.hash);
  const id = adresse.conversation || "";
  const existe = id ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === id) : null;
  if (id && !existe) return false;
  const cible = messageCible(adresse);
  const enMemoire = !id ? [] : filAffiche && filAffiche.id === id && !filAffiche.chargement ? filAffiche.messages : fils.lire(id);
  if (cible && !(enMemoire || []).some((m) => m.id === cible)) return false;
  if (id) void marquerLue(id);
  const ouvertureNeuve = changerOuverte(id);
  // Une lecture encore en route pour la conversation d'avant ne retient plus rien.
  abandonner();
  const chargement = !!id && !enMemoire;
  repriseLignes = lignesAffichees(live);
  let vue;
  try {
    vue = construire({ idOuvert: id, messages: enMemoire || [], erreur: null, avant: live, chargement });
  } finally {
    repriseLignes = null;
  }
  integrer(live, vue);
  // Le routeur place le défilement (apresInsertion) ; la base est relue juste après, et le fil se complète sur place.
  if (id) {
    const placer = live.apresInsertion;
    live.apresInsertion = () => {
      if (placer) placer();
      if (ouvertureNeuve) focusTitre(live);
      setTimeout(() => actualiserWhatsApp({ tout: true }), 0);
    };
  }
  return true;
}

// Les lignes de la liste affichée, par conversation (reprises si rien n'a changé, cleLigne).
const lignesAffichees = (live) => new Map([...live.querySelectorAll(".wa-conversations > li[data-conv]")].filter((li) => li.cle).map((li) => [li.dataset.conv, li]));

function integrer(live, vue) {
  const listeLive = [...live.children].find((n) => n.classList.contains("wa-liste"));
  const listeNeuve = [...vue.children].find((n) => n.classList.contains("wa-liste"));
  const bilan = transposer(listeLive, listeNeuve, { recursifs: (a) => a.matches(".wa-conversations") });
  copierAttributs(listeLive, listeNeuve);
  for (const n of [...live.children]) if (n !== listeLive) n.remove();
  live.append(...[...vue.children].filter((n) => n !== listeNeuve));
  // Les attributs de l'écran neuf (conversation, dernier message, avec-fil), sans perdre la route posée par app.mjs.
  const route = live.dataset.route;
  copierAttributs(live, vue);
  if (route) live.dataset.route = route;
  live.apresInsertion = vue.apresInsertion;
  if (bilan.differes.length) reprendreApresFocus(live);
}

// L'écran, construit d'un bloc à partir des données en mémoire et des messages lus : sans attente, pour qu'une mise à jour sur place se
// fasse dans la même tâche (rien d'affiché à moitié). `surPlace` : l'écran neuf sert seulement de modèle à l'écran affiché.
function construire({ idOuvert, messages, erreur, avant, surPlace = false, chargement = false }) {
  rendreSurPlace = surPlace;
  const racine = h("div", { class: "wa", "data-titre": tr("WhatsApp") });
  const defilListe = avant ? (avant.querySelector(".wa-liste") || {}).scrollTop || 0 : 0;
  // Ce que ce rendu montre de la conversation ouverte : le retour sur l'onglet ne marque lu que si rien n'est arrivé depuis.
  const vue = idOuvert ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === idOuvert) : null;
  affiche = vue ? { id: idOuvert, dernier: vue.dernier_message_le || null } : null;
  const conversations = trierConversations(etat.brut.whatsapp_conversations || []);
  const propositions = etat.brut.whatsapp_propositions || [];
  const courantes = propositionsCourantes(propositions);
  // Un brouillon ne survit pas à sa proposition (traitée, ignorée, remplacée), un envoi incertain non plus.
  const aFaire = new Set(propositions.filter((p) => p.statut === "a_faire").map((p) => p.id));
  for (const id of [...brouillons.keys()]) if (!aFaire.has(id)) brouillons.delete(id);
  for (const id of [...envoisIncertains]) if (!aFaire.has(id)) envoisIncertains.delete(id);
  for (const id of [...aRetirer.keys()]) if (!aFaire.has(id) && !id.startsWith("libre:")) aRetirer.delete(id);
  for (const id of [...envoisPrepares.keys()]) if (!aFaire.has(id)) envoisPrepares.delete(id);
  const ouverte = idOuvert ? conversations.find((c) => c.id === idOuvert) || null : null;
  const etapes = etapesDisponibles();
  const filtrer = (liste, f) =>
    f === FILTRE_PRET.valeur
      ? filtrerPretes(liste)
      : estFiltreEtape(f)
      ? filtrerParEtape(liste, f)
      : etapes && clesDuNumero().includes(f)
      ? liste.filter((c) => dansEntreprise(c, f))
      : etapes && f === "a_trier"
      ? liste.filter(aTrierNonClient)
      : filtrerConversations(liste, f, marqueDe);
  // Lot C, point 3 : les archivées seulement sous « Archivées », jamais ailleurs.
  const filtrerTout = (liste, f) =>
    f === "archivees"
      ? liste.filter(estArchivee)
      : f === "miennes"
      ? liste.filter((c) => !estArchivee(c) && c.assigne_a === moiId())
      : f === "non_attribuees"
      ? liste.filter((c) => !estArchivee(c) && !c.assigne_a)
      : filtrer(liste.filter((c) => !estArchivee(c)), f);
  if ((filtre === "miennes" || filtre === "non_attribuees") && !attributionActive()) filtre = "toutes";
  if (filtre === null) filtre = filtreDeDepart(conversations);
  if (filtre === "archivees" && !rangementDisponible()) filtre = "toutes";
  // La conversation ouverte (notification, lien) reste visible dans la liste, quel que soit le filtre choisi.
  if (ouverte && !filtrerTout([ouverte], filtre).length) filtre = estArchivee(ouverte) ? "archivees" : "toutes";
  const liste = filtrerTout(conversations, filtre);
  // Les chiffres des filtres ne comptent pas les archivées (elles ont le leur).
  const actives = conversations.filter((c) => !estArchivee(c));
  const nombres = chiffresFiltres(actives, propositions, marqueDe);
  const reglage = (etat.brut.whatsapp_reglages || [])[0] || null;
  // « À faire » (PR B) : tout ce qui attend, trié par urgence, sans IA. Placé après « Toutes ».
  const aFaireBoite = aFaireDeLaBoite(entitesWhatsApp());
  nombres.a_faire = aFaireBoite.nombre;
  if (filtrePretDisponible()) nombres[FILTRE_PRET.valeur] = nombrePretes(actives);
  // Migration 105 : un filtre par étape (« Prêt à réserver » en devient un) ; Secret et Taxi comptent les clients qui ont une étape chez
  // elles ; « À trier » ne garde que les contacts qui ne sont pas des clients, et disparaît s'il est vide.
  const parEtape = etapes ? filtresEtapes(actives, filtre) : [];
  for (const f of parEtape) nombres[f.valeur] = f.nombre;
  if (etapes) {
    for (const m of clesDuNumero()) nombres[m] = actives.filter((c) => dansEntreprise(c, m)).length;
    nombres.a_trier = actives.filter(aTrierNonClient).length;
  }
  // Lot L10 : un filtre par entreprise du numéro, seulement s'il en sert plusieurs (nom court).
  const suite = [...FILTRES.slice(1), ...filtresEntreprisesEcran()].filter((f) => !etapes || f.valeur !== "a_trier" || nombres.a_trier || filtre === "a_trier");
  nombres.archivees = conversations.filter(estArchivee).length;
  const archives = rangementDisponible() && (nombres.archivees || filtre === "archivees") ? [{ valeur: "archivees", libelle: N_("Archivées") }] : [];
  // Lot D : « Les miennes » et « Non attribuées », seulement à plusieurs.
  if (attributionActive()) {
    nombres.miennes = actives.filter((c) => c.assigne_a === moiId()).length;
    nombres.non_attribuees = actives.filter((c) => !c.assigne_a).length;
  }
  const parPersonne = attributionActive() ? [{ valeur: "miennes", libelle: N_("Les miennes") }, { valeur: "non_attribuees", libelle: N_("Non attribuées") }] : [];
  const filtres = [FILTRES[0], { valeur: "a_faire", libelle: N_("À faire") }, ...(etapes ? parEtape : filtrePretDisponible() ? [FILTRE_PRET] : []), ...parPersonne, ...suite, ...archives];

  // WA-06, WA-07 et D5 (vague 2) : une seule rangée. « Toutes » et « À faire » en puces, le reste (étapes, entreprises, à trier) dans un
  // menu « Filtrer ». Un nombre a un seul sens par pastille : « À faire » compte ce qui attend, chaque étape ou entreprise ses conversations,
  // « Toutes » n'en porte pas.
  const { principales, autres } = rangeeFiltres(filtres);
  const nombreDe = (f) => (f.valeur === "toutes" ? null : nombres[f.valeur] || null);
  const choix = puces({ libelle: tr("Afficher"), valeur: filtre, options: principales.map((f) => ({ valeur: f.valeur, libelle: tr(f.libelle), nombre: nombreDe(f) })), onchange: (v) => ((filtre = v), rafraichir()) });
  if (autres.length) {
    const dansMenu = autres.some((f) => f.valeur === filtre);
    const menu = h(
      "select",
      { class: `wa-filtre-plus${dansMenu ? " actif" : ""}`, "aria-label": tr("Filtrer par étape ou entreprise") },
      h("option", { value: "" }, tr("Filtrer")),
      autres.map((f) => h("option", { value: f.valeur, selected: f.valeur === filtre }, nombreDe(f) ? `${tr(f.libelle)} (${nombreDe(f)})` : tr(f.libelle)))
    );
    if (!dansMenu) menu.value = "";
    menu.addEventListener("change", () => ((filtre = menu.value || "toutes"), rafraichir()));
    choix.noeud.append(menu);
  }
  choix.noeud.classList.add("wa-filtres");
  const colonneListe = h(
    "section",
    { class: "wa-liste", "aria-label": tr("Conversations") },
    h(
      "div",
      { class: "wa-liste-tete" },
      h("h1", null, tr("WhatsApp")),
      reglage && reglage.numero ? h("p", { class: "sous" }, numeroAffiche(reglage.numero)) : null,
      // Le canal temps réel est coupé : l'écran se relit toutes les 5 s en attendant (app.mjs). La pastille suit l'état du canal sur place.
      h("span", { class: "wa-direct", role: "status", title: tr("Le temps réel est coupé : l'écran se met à jour toutes les 5 secondes en attendant qu'il revienne."), hidden: !directCoupe(etat.store.etatDirect ? etat.store.etatDirect().whatsapp : "abonne") }, tr("Mise à jour toutes les 5 s"))
    ),
    champRechercheListe(),
    reglage && reglage.reception_active === false ? h("p", { class: "bandeau-info", role: "status" }, tr("Réception coupée dans les Réglages. Les nouveaux messages n'arrivent plus ici.")) : null,
    etat.brut.whatsapp_propositions_disponible === false ? h("p", { class: "bandeau-info", role: "status" }, tr("Les réponses préparées arriveront avec la migration 59.")) : null,
    requete(rechercheListe.q) ? null : choix.noeud,
    requete(rechercheListe.q)
      ? resultatsRecherche(conversations, courantes, idOuvert)
      : filtre === "a_faire"
      ? listeAFaire(aFaireBoite, { entites: entitesWhatsApp(), idOuvert })
      : liste.length
      ? h("ul", { class: "wa-conversations" }, liste.map((c) => ligneConversation(c, courantes.get(c.id), c.id === idOuvert)))
      : filtre === FILTRE_PRET.valeur
      ? videPret()
      : estFiltreEtape(filtre)
      ? h("p", { class: "aide wa-liste-vide" }, tr("Aucune conversation à cette étape."))
      : h("p", { class: "aide wa-liste-vide" }, filtre === "a_trier" ? tr("Rien à trier. Les conversations d'un numéro inconnu arrivent ici.") : tr("Aucune conversation. Les messages reçus sur le numéro arrivent ici, avec une notification si la cloche est activée."))
  );
  racine.append(colonneListe);
  if (idOuvert && !ouverte) {
    racine.classList.add("avec-fil");
    racine.append(h("section", { class: "wa-fil wa-fil-vide" }, h("a", { class: "bouton-icone lien wa-retour", href: "#/whatsapp", "aria-label": tr("Retour aux conversations") }, icone("retour", 22)), h("p", { class: "aide" }, tr("Cette conversation n'existe plus ou n'est pas dans vos entreprises."))));
  } else if (ouverte) {
    racine.classList.add("avec-fil");
    const noeud = fil(ouverte, courantes.get(ouverte.id) || null, messages, erreur, chargement);
    racine.append(noeud);
    // Ce que l'écran montre, gardé pour la mise à jour sur place et pour rouvrir la conversation sans attendre.
    filAffiche = { id: ouverte.id, messages, chargement };
    if (!erreur && !chargement) fils.garder(ouverte.id, messages);
    // Mise à jour sur place : le défilement est tenu par actualiserWhatsApp, pas de placement ici.
    if (surPlace) {
      racine.dataset.conversation = ouverte.id;
      racine.dataset.dernier = messages.length ? messages[messages.length - 1].id : "";
      return racine;
    }
    // Défilement (23.11.2026) : à l'ouverture, le dernier message ; ensuite, la conversation reste en bas tant que Nani n'a pas fait défiler
    // elle-même (images qui arrivent, message reçu). Si elle lit plus haut, rien ne la déplace : « Nouveaux messages ↓ » apparaît.
    const dernier = messages.length ? messages[messages.length - 1].id : "";
    racine.dataset.conversation = ouverte.id;
    racine.dataset.dernier = dernier;
    const meme = !!avant && avant.dataset.conversation === ouverte.id;
    const zone = noeud.querySelector(".wa-messages");
    const ancienneZone = meme ? avant.querySelector(".wa-messages") : null;
    const precedent = meme && suiviFil && suiviFil.zone === ancienneZone && !suiviFil.ctrl.arrete ? suiviFil : null;
    const nouveau = meme && avant.dataset.dernier !== dernier;
    const decision = decisionArrivee({ premiere: !precedent, nouveau, colle: precedent ? precedent.ctrl.colle : true, deMoi: nouveau && messages.length > 0 && messages[messages.length - 1].sens === "sortant" && messages[messages.length - 1].origine === "gestion" });
    // Ce que Nani lit, relevé sur l'écran encore affiché : la bulle lue est retrouvée après le redessin.
    const lectureAvant = precedent ? precedent.ctrl.instantane() : null;
    // Redessin sans message neuf, Nani en bas : elle y reste, à la même distance sous le dernier message (téléphone).
    const ecartAvant = precedent && !nouveau ? precedent.ctrl.ecart : 0;
    const dejaAnnonce = !!(precedent && precedent.bouton && !precedent.bouton.hidden);
    const bouton = h("button", { class: "wa-nouveaux", type: "button", hidden: true }, tr("Nouveaux messages"), h("span", { "aria-hidden": "true" }, " ↓"));
    zone.append(bouton);
    // Le message cité par l'adresse (PR B), montré une seule fois pour cette adresse : un redessin ne ramène pas Nani dessus.
    const cible = messageCible(lireAdresse(location.hash));
    const cle = cible ? `${ouverte.id}|${cible}` : "";
    if (!cible) messageMontre = "";
    // Téléphone (la page défile) : le dernier message en haut de l'écran, la réponse préparée et Copier juste dessous.
    const cibleTelephone = () => {
      const derniere = [...zone.querySelectorAll(".wa-bulle")].pop();
      if (!derniere) return Infinity;
      const tete = noeud.querySelector(".wa-fil-tete");
      // L'en-tête est collé en haut une fois la page défilée : sa hauteur plus sa position collée.
      const haut = tete ? tete.offsetHeight + (parseFloat(getComputedStyle(tete).top) || 0) : 0;
      return window.scrollY + derniere.getBoundingClientRect().top - haut - 12;
    };
    // Appelé par app.mjs juste après la mise en place de l'écran, avant l'affichage : la position est rendue sans image intermédiaire.
    racine.apresInsertion = () => {
      // Un redessin (message reçu, synchronisation) reprend les bulles inchangées de l'écran qu'il remplace : leurs photos restent chargées.
      // Fait ici seulement, une fois l'ancien écran retiré : un rendu abandonné (un plus récent a pris le relais) ne lui vole rien.
      if (ancienneZone) reprendreBulles(ancienneZone, zone);
      // L'écran affiché : celui-ci, ou l'écran déjà en place qui l'a intégré (passage d'une conversation à l'autre, integrer).
      const cadre = racine.isConnected ? racine : document.querySelector("#principal > .wa") || racine;
      const colonne = cadre.querySelector(".wa-liste");
      if (colonne && defilListe) colonne.scrollTop = defilListe;
      if (suiviFil) (suiviFil.ctrl.arreter(), suiviFil.retirer && suiviFil.retirer());
      const ctrl = suivreFil(zone, { cibleFenetre: cibleTelephone, bouton });
      suiviFil = { zone, ctrl, bouton, retirer: suivreLecture(zone, ouverte.id) };
      // Montré, le message quitte l'adresse : un rechargement ou un redessin ne ramène plus dessus.
      if (cle && cle !== messageMontre && montrerMessage(cadre, cible)) {
        messageMontre = cle;
        history.replaceState(null, "", adresseDansBoite(ouverte));
        return void ctrl.garder(ctrl.instantane());
      }
      if (decision === "bas") ctrl.bas({ ecart: ecartAvant });
      else ctrl.garder(lectureAvant, { annoncer: decision === "annoncer" || dejaAnnonce });
    };
  } else {
    filAffiche = null;
    if (!surPlace && suiviFil) (suiviFil.ctrl.arreter(), suiviFil.retirer && suiviFil.retirer(), (suiviFil = null));
    // D11 (vague 2) : sans conversation ouverte, la colonne de droite montre ce qui attend (« À faire »), sauf si la liste le montre déjà.
    const fileAFaire = filtre !== "a_faire" && aFaireBoite.nombre > 0;
    racine.append(
      h(
        "section",
        { class: `wa-fil wa-fil-vide seulement-bureau${fileAFaire ? " avec-afaire" : ""}`, "aria-label": fileAFaire ? tr("À faire") : null },
        fileAFaire ? [h("h2", { class: "wa-vide-titre" }, tr("À faire")), listeAFaire(aFaireBoite, { entites: entitesWhatsApp(), idOuvert: "" })] : h("p", { class: "aide" }, tr("Choisissez une conversation."))
      )
    );
    // Mise à jour sur place (filtre changé, message reçu) : la colonne de droite fait partie de l'écran modèle, sinon elle disparaît.
    if (surPlace) return racine;
    // La liste garde sa position entre deux rendus.
    if (defilListe)
      setTimeout(() => requestAnimationFrame(() => {
        const colonne = racine.isConnected && racine.querySelector(".wa-liste");
        if (colonne) colonne.scrollTop = defilListe;
      }), 0);
  }
  return racine;
}

// ---- Mise à jour sur place (29.11.2026) ----------------------------------------------------------------------------------------------
// Un message reçu, un statut « remis » ou « lu », une réponse préparée, une relecture au retour sur l'onglet : l'écran affiché est mis à jour
// morceau par morceau (views/whatsapp-sur-place.mjs) au lieu d'être refait. La liste garde son défilement, le fil garde sa position, le
// brouillon, le curseur, le focus et le clavier du téléphone restent. Un morceau changé qui a le focus (réponse en cours de frappe, nom en
// cours de saisie) attend que le focus le quitte ; tout le reste se met à jour tout de suite, messages compris.
// `plan` (app.mjs, whatsapp-direct-calc.mjs) : { tout } relit tous les messages de la conversation ouverte, { ids, retires } seulement ceux-là ;
// sans rien, seule la boîte en mémoire est redessinée. Rend faux si l'écran doit être refait (autre conversation, écran absent).
let fileMaj = Promise.resolve(true);
let planEnAttente = null;
let promesseEnAttente = null;
const unir = (a, b) => ({ tout: !!(a.tout || b.tout), recents: !!(a.recents || b.recents), ids: [...new Set([...(a.ids || []), ...(b.ids || [])])], retires: [...new Set([...(a.retires || []), ...(b.retires || [])])] });
function ecranSurPlace() {
  const live = document.querySelector("#principal > .wa");
  if (!live || live.classList.contains("wa-indisponible") || !/^#\/whatsapp/.test(location.hash) || !etat.brut || !etat.brut.whatsapp_disponible) return null;
  return surPlacePossible({ affichee: live.dataset.conversation || "", voulue: lireAdresse(location.hash).conversation || "" }) ? live : null;
}
// Région d'annonce des messages reçus (R371-05) : une seule, hors de la liste des bulles (que la mise à jour sur place remplace) et hors de
// l'écran, polie. Vidée puis remplie au tour suivant : deux annonces identiques de suite sont lues toutes les deux.
let regionArrivees = null;
function annoncerArrivee(n, nom) {
  if (!regionArrivees || !regionArrivees.isConnected) {
    regionArrivees = h("div", { class: "visuellement-cache wa-annonce", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    document.body.append(regionArrivees);
  }
  const texte = n > 1 ? tr("{n} nouveaux messages de {nom}", { n, nom }) : tr("Nouveau message de {nom}", { nom });
  regionArrivees.textContent = "";
  clearTimeout(annonceVidee);
  setTimeout(() => {
    if (regionArrivees) regionArrivees.textContent = texte;
  }, 50);
  // Le nom du client ne reste pas dans la page (autre personne dans le même onglet) : l'annonce est lue, puis vidée.
  annonceVidee = setTimeout(() => {
    if (regionArrivees) regionArrivees.textContent = "";
  }, 8000);
}
let annonceVidee = 0;
export function actualiserWhatsApp(plan = {}) {
  if (!ecranSurPlace()) return Promise.resolve(false);
  // Une mise à jour à la fois ; ce qui arrive pendant ce temps se regroupe en une seule suivante (rien n'est perdu).
  if (planEnAttente) {
    planEnAttente = unir(planEnAttente, plan);
    return promesseEnAttente;
  }
  planEnAttente = unir({}, plan);
  promesseEnAttente = fileMaj = fileMaj.then(() => {
    const p = planEnAttente;
    planEnAttente = null;
    return majSurPlace(p).catch((err) => (console.warn(err), false));
  });
  return promesseEnAttente;
}

// Le fil relu en entier (les 500 derniers, comme whatsappMessages) : au-delà, les plus anciens déjà affichés restent.
const toutRelu = (affiches, relus) => fusionnerMessages(affiches, { relus, tout: true, tronque: relus.length >= 500 });
// Une lecture du fil ne retient jamais l'écran : 12 s au plus (réseau qui ne répond pas, la file des mises à jour resterait bloquée derrière
// elle), et abandonnée dès que Nani change de conversation (naviguer).
export const DELAI_LECTURE_MS = 12000;
const ABANDON = Symbol("abandon");
let abandonner = () => {};
function course(promesse) {
  let minuterie = null;
  const abandon = new Promise((ok) => (abandonner = () => ok(ABANDON)));
  const delai = new Promise((_, non) => (minuterie = setTimeout(() => non(new Error(tr("La lecture a pris trop de temps"))), DELAI_LECTURE_MS)));
  return Promise.race([promesse, abandon, delai]).finally(() => clearTimeout(minuterie));
}
async function majSurPlace(plan) {
  const live = ecranSurPlace();
  if (!live) return false;
  if ((etat.session ? etat.session.id : null) !== sessionVue) return false;
  const idOuvert = lireAdresse(location.hash).conversation || "";
  const existe = idOuvert ? (etat.brut.whatsapp_conversations || []).find((x) => x.id === idOuvert) : null;
  const memeFil = !!filAffiche && filAffiche.id === idOuvert && !filAffiche.chargement;
  let messages = memeFil ? filAffiche.messages : [];
  let erreur = null;
  // Abandonnée (autre conversation ouverte entre-temps) : rien à dessiner ici, la navigation s'en charge.
  const lire = async (promesse) => {
    const r = await course(promesse);
    if (r === ABANDON) throw ABANDON;
    return r;
  };
  if (existe) {
    try {
      if (plan.tout || !memeFil) messages = toutRelu(messages, await lire(etat.store.whatsappMessages(idOuvert)));
      else if (plan.recents) {
        // Repli (canal coupé) : les 50 derniers suffisent pour un message reçu ou un statut ; les plus anciens affichés restent.
        const relus = await lire(etat.store.whatsappMessages(idOuvert, { limite: 50 }));
        messages = fusionnerMessages(messages, { relus, tout: true, tronque: relus.length >= 50 });
      } else if (plan.ids.length || plan.retires.length) {
        // Seulement les messages annoncés (Realtime) ; sans lecture par identifiants (colonne absente, démonstration), tout le fil.
        const relus = plan.ids.length && etat.store.whatsappMessagesIds ? await lire(etat.store.whatsappMessagesIds(idOuvert, plan.ids)) : [];
        messages = relus === null ? toutRelu(messages, await lire(etat.store.whatsappMessages(idOuvert))) : fusionnerMessages(messages, { relus, retires: plan.retires });
      }
    } catch (err) {
      if (err === ABANDON) return true;
      // Réseau coupé : les messages déjà affichés restent, la relecture suivante (retour du réseau, repli) complète.
      console.warn(err);
      if (!messages.length) erreur = err;
    }
  }
  // Une navigation pendant la lecture : c'est elle qui dessine.
  if (document.querySelector("#principal > .wa") !== live || (lireAdresse(location.hash).conversation || "") !== idOuvert) return true;
  // Les bulles « envoi en cours » posées ou retirées pendant la lecture : la liste la plus récente fait foi.
  if (filAffiche && filAffiche.id === idOuvert) messages = fusionnerMessages(messages.filter((m) => !estLocal(m)), { relus: filAffiche.messages.filter(estLocal) });
  // Repère de mesure (scripts/whatsapp-mesure-demo.js) : le temps de calcul d'une mise à jour sur place, lecture réseau exclue.
  const t0 = performance.now();
  const zoneAvant = live.querySelector(".wa-messages");
  const suivi = suiviFil && suiviFil.zone === zoneAvant && !suiviFil.ctrl.arrete ? suiviFil : null;
  // Lu avant de toucher au fil : la personne est-elle en bas, ou lit-elle plus haut ?
  const colle = suivi ? suivi.ctrl.colle : true;
  // En bas (ou un message va l'y amener) et onglet visible : la conversation est lue, la pastille tombe dans ce même passage.
  if (idOuvert && colle && document.visibilityState === "visible") void marquerLue(idOuvert);
  // Fil agrandi vers le haut puis Nani revenue en bas : la fenêtre revient aux 150 derniers (au-delà de 1 000 bulles, chaque message reçu
  // coûtait plus de 25 ms, mesuré le 29.11.2026). Rien ne bouge à l'écran : le bas reste en place.
  if (idOuvert && colle) reduireFenetre(idOuvert, messages);
  // Ce que Nani lit plus haut : la même bulle reste au même endroit, même si des messages plus anciens s'ajoutent au-dessus.
  const lecture = suivi && !colle ? suivi.ctrl.instantane() : null;
  const dernierAvant = live.dataset.dernier || "";
  reprise = new Map([...live.querySelectorAll(".wa-messages [data-message]")].filter((b) => b.empreinte).map((b) => [b.dataset.message, b]));
  repriseLignes = lignesAffichees(live);
  const dejaAffichees = [...reprise.keys()];
  let neuf;
  try {
    neuf = construire({ idOuvert, messages, erreur, avant: live, surPlace: true });
  } finally {
    reprise = null;
    repriseLignes = null;
  }
  const bilan = transposer(live, neuf, {
    recursifs: (a) => a.matches(".wa-liste, .wa-fil, .wa-messages, .wa-jour, .wa-conversations"),
    garderToujours: (a) => a.nodeType === 1 && a.classList.contains("wa-nouveaux"),
  });
  // Une bulle reprise qui n'a pas trouvé sa place (nouvelle journée, par exemple) : la bulle affichée prend la place de son repère.
  for (const t of live.querySelectorAll(".wa-messages [data-message][hidden], [data-repere]")) if (t.vivant) t.replaceWith(t.vivant);
  // Les messages arrivés depuis l'écran d'avant entrent en fondu (pas ceux d'une fenêtre agrandie vers le haut).
  if (dernierAvant) {
    const connues = new Set(dejaAffichees);
    const bulles = [...live.querySelectorAll(".wa-messages .wa-bulle[data-message]")];
    const iAvant = bulles.findIndex((b) => b.dataset.message === dernierAvant);
    for (const b of bulles.slice(iAvant + 1)) {
      if (connues.has(b.dataset.message)) continue;
      b.classList.add("wa-arrivee");
      b.addEventListener("animationend", () => b.classList.remove("wa-arrivee"), { once: true });
    }
  }
  // R371-05 : un message du client arrivé dans la conversation ouverte est annoncé aux lecteurs d'écran, une fois par lot.
  const arrives = idOuvert && existe ? entrantsArrives(messages, { connues: new Set(dejaAffichees), dernierAvant }) : 0;
  if (arrives) annoncerArrivee(arrives, nomConversation(existe, clientDe(existe)));
  for (const k of ["conversation", "dernier"]) {
    if (neuf.dataset[k] !== undefined) live.dataset[k] = neuf.dataset[k];
    else delete live.dataset[k];
  }
  live.classList.toggle("avec-fil", neuf.classList.contains("avec-fil"));
  // Le bouton « Nouveaux messages » reste le dernier du fil.
  if (suivi && suivi.bouton && suivi.bouton.parentNode === zoneAvant && zoneAvant.lastElementChild !== suivi.bouton) zoneAvant.append(suivi.bouton);
  if (suivi && live.querySelector(".wa-messages") === zoneAvant) {
    suivi.ctrl.observer();
    const dernier = live.dataset.dernier || "";
    if (dernier && dernier !== dernierAvant) {
      const m = messages[messages.length - 1];
      const deMoi = !!m && m.sens === "sortant" && m.origine === "gestion";
      // En bas, ou un message que Nani vient d'envoyer : le fil descend. Plus haut : rien ne bouge, « Nouveaux messages ↓ » apparaît.
      if (colle || deMoi) suivi.ctrl.bas();
      else {
        suivi.ctrl.garder(lecture, { annoncer: true });
      }
    } else if (lecture) suivi.ctrl.garder(lecture, { annoncer: !!(suivi.bouton && !suivi.bouton.hidden) });
  }
  if (bilan.differes.length) reprendreApresFocus(live);
  if (performance.measure) performance.measure("wa-maj", { start: t0, end: performance.now() });
  return true;
}

// Un morceau changé gardé tel quel parce qu'il a le focus ou montre un retour bref (« Copié ») : il se met à jour dès que c'est fini.
// R371-09 : un seul écouteur de fin de retour bref, posé une fois sur le document, qui ne vise que l'écran en attente. Avant, chaque attente
// posait le sien et gardait l'écran détaché (navigation entre-temps) jusqu'au prochain « Copié ».
let ecranEnAttente = null;
let ecouteEphemere = false;
function reprendreApresFocus(live) {
  if (live.repriseFocus) return;
  live.repriseFocus = true;
  if (!ecouteEphemere) {
    ecouteEphemere = true;
    document.addEventListener("wa-ephemere-fin", () => ecranEnAttente && ecranEnAttente.fin());
  }
  const fin = () => {
    live.removeEventListener("focusout", fin);
    if (ecranEnAttente && ecranEnAttente.live === live) ecranEnAttente = null;
    live.repriseFocus = false;
    // Le focus part d'un champ vers un autre : on attend qu'il soit posé.
    setTimeout(() => live.isConnected && actualiserWhatsApp({}), 0);
  };
  live.addEventListener("focusout", fin);
  // Un autre écran attendait encore (il a quitté la page) : il n'est plus retenu.
  if (ecranEnAttente && ecranEnAttente.live !== live) ecranEnAttente.live.repriseFocus = false;
  ecranEnAttente = { live, fin };
}
// Retour bref sur un bouton (« Copié », « Préparation demandée… ») : la mise à jour sur place ne le remplace pas avant la fin.
function ephemere(bouton, ms) {
  bouton.dataset.ephemere = "";
  clearTimeout(bouton.finEphemere);
  bouton.finEphemere = setTimeout(() => {
    delete bouton.dataset.ephemere;
    document.dispatchEvent(new Event("wa-ephemere-fin"));
  }, ms);
}

// La bulle « envoi en cours » (envoyer) : posée tout de suite dans le fil affiché, retirée si rien n'est parti, remplacée par le vrai message
// dès qu'il est relu (fusionnerMessages : jamais deux fois).
let numeroLocal = 0;
function poserLocale(conversationId, texte, envoiId = null, piece = null) {
  if (!filAffiche || filAffiche.id !== conversationId) return null;
  const m = bulleLocale({ conversationId, texte, n: ++numeroLocal, envoiId });
  // Une pièce jointe : la bulle montre sa vignette (aperçu local) ou son nom pendant l'envoi.
  if (piece) Object.assign(m, { type: piece.genre, texte: String(texte || "").trim() || null, medias: [{ type: piece.genre, nom: piece.nom, taille: piece.fichier.size, statut: "local", apercu: piece.apercu, largeur: piece.largeur, hauteur: piece.hauteur }] });
  filAffiche = { id: conversationId, messages: fusionnerMessages(filAffiche.messages, { relus: [m] }) };
  void actualiserWhatsApp({});
  return m;
}
function retirerLocale(m) {
  if (!m || !filAffiche || filAffiche.id !== m.conversation_id) return;
  filAffiche = { id: filAffiche.id, messages: filAffiche.messages.filter((x) => x.id !== m.id) };
}
