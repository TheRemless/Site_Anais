// Envoi d'un voucher en image : on le fabrique dans la page (l'impression ne fonctionne pas sur la plupart des téléphones), on l'aperçoit,
// puis on le partage (liste de partage du téléphone) ou on l'envoie sur WhatsApp depuis l'ordinateur.
// Sur téléphone, le partage de fichier ouvre la liste de WhatsApp : on y choisit le contact. Un lien WhatsApp ne peut pas joindre d'image, donc
// on ne peut pas écrire directement dans la conversation d'un numéro. Sur ordinateur, la conversation du numéro s'ouvre et l'image est copiée
// pour être collée (sinon téléchargée).
// Un envoi qui part se note tout seul dans le dossier (partage terminé, ou conversation ouverte avec l'image copiée) ; un partage annulé ou en
// échec ne note rien. « Noter les envois » (envois-vouchers.mjs) reste là pour corriger.
import { etat, nomClient, partenaireDe, resumeDossier, reglages, entiteActive, peut, naviguer, modifier, apresDocumentsDe, dossiersSansDocuments } from "../etat.mjs";
import { estTaxi, estBookingConfirmation, estBookingSecret } from "../taxi-calc.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { h, modal, toast } from "../ui.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
import { envoiANoter } from "../envoi-voucher-calc.mjs";
import { noterEnvoi } from "./envois-vouchers.mjs";
import { renderVoucher, imprimerVoucher, vouchersDuDossier, sourcesVoucher, langueDeLaReservation, textesPerimes, dispositionAffichee } from "./voucher.mjs";
import { ajusterBooking } from "./voucher-taxi.mjs";
import { numeroVoucher, messageVoucher, gabaritConfirmationVoucher, gabaritsPropose, variablesMessage, lienWhatsApp, controlesVoucher, paiementDuService, ramassagePartage } from "../operations-calc.mjs";
import { variablesVoucher, sansLignesVides } from "../message-voucher-calc.mjs";
import { textesVoucher, LANGUES_VOUCHER } from "../textes-voucher.mjs";
import { origineLangue, nomFichierLangue } from "../voucher-langue-calc.mjs";
import { chiffres } from "../partenaires-calc.mjs";
import { moyen, partageFichiers, partager, enregistrer, copierTexte, copierImage, raccourci, zoneEnvoi } from "./partage.mjs";
import { tr, N_, langueActive } from "../i18n.mjs";
import { conversationPourVoucher, boutonVoucherWhatsApp } from "./voucher-whatsapp.mjs";
import { envoiDirectOuvert } from "../whatsapp-voucher-calc.mjs";
import { pickupEnviron, deviseDe } from "../documents-reglages-calc.mjs";
import { coordonnees } from "../variables-agence-calc.mjs";
import { essentiellesMasquees } from "../atelier-calc.mjs";
import { contexteOrg } from "../contexte-org.mjs";

// Ce qui manque à un voucher (controlesVoucher), dit aussi sur les cartes « Voucher » de l'Assistant (agent-cartes-voucher.mjs).
export const AVERTISSEMENTS = {
  non_confirmee: N_("La réservation n'est pas confirmée par le partenaire."),
  sans_date: N_("La date du service n'est pas renseignée."),
  sans_heure: N_("L'heure de pickup n'est pas renseignée."),
  sans_lieu: N_("Le lieu de pickup n'est pas renseigné."),
  lieu_adresse_client: N_("Le lieu de pickup n'est pas renseigné : le voucher affichera l'adresse du client."),
  heure_sans_lieu: N_("Heure de pickup sans lieu : le voucher n'imprime aucun pickup. Ajoutez le lieu si le pickup est compris."),
  sans_programme: N_("Retour au point de départ sans programme : le client et le chauffeur ne sauront pas ce qui est prévu."),
};


// Image PNG d'un voucher, à deux fois la taille de l'écran pour rester nette. Sans la hauteur minimale d'une page A4 : l'image s'arrête au contenu.
// `contexte` (facultatif) : client et dossier pas encore en base, pour l'aperçu de l'écran « Nouveau voucher » (voir renderVoucher).
export async function imageVoucher(x, contexte = undefined) {
  // Les options et la composition du service sont sur sa facture : pas d'image sans l'avoir lue.
  return apresDocumentsDe([x.reservation], () => imageDuRendu(renderVoucher(x, contexte)));
}

// La même image depuis un voucher déjà rendu (renderVoucher) : les cartes de l'Assistant rendent le voucher d'une autre entreprise dans
// son entreprise, d'un trait, puis en font l'image une fois revenues (agent-cartes-voucher.mjs).
export async function imageDuRendu(noeud) {
  const { default: html2canvas } = await import("../../vendor/html2canvas.mjs");
  const hote = h("div", { class: "hote-image", "aria-hidden": "true" }, noeud);
  document.body.append(hote);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    // decode() ne se résout jamais dans une page passée en arrière-plan (téléphone qui change d'application) : trois secondes au plus.
    const delai = () => new Promise((ok) => setTimeout(ok, 3000));
    await Promise.all([...hote.querySelectorAll("img")].map((i) => (i.decode ? Promise.race([i.decode().catch(() => {}), delai()]) : null)));
    // Booking confirmation : resserrée tant que son pied dépasse la page (polices chargées, mesure réelle).
    ajusterBooking(hote);
    const canvas = await html2canvas(hote.firstChild, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
    return await new Promise((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error(tr("L'image n'a pas pu être fabriquée.")))), "image/png"));
  } finally {
    hote.remove();
  }
}

let adresseApercu = null;

// Le message sous le voucher dans sa langue : en anglais celui de l'entreprise (ses messages, sinon le modèle de départ) ; dans une autre langue le
// message de l'entreprise écrit dans cette langue (écran Messages), sinon le modèle de la table de textes de la langue.
export function gabaritVoucherLangue(stockes, defauts, langue, t, booking) {
  if (langue === "en") return gabaritConfirmationVoucher(stockes, defauts);
  // Le message « voucher » de l'entreprise dans cette langue, jamais sa « confirmation » (qui ne parle pas du voucher en pièce jointe).
  const propre = gabaritsPropose(stockes, [], { pour: "client", langue, cle: "voucher" }).choisi;
  if (propre && propre.corps) return propre.corps;
  return t(booking ? "message_booking" : "message_voucher");
}
// Le choix de la langue pour ce dossier : posé sur ce voucher et sur ceux du dossier qui ne sont pas encore partis chez le client (un voucher déjà
// parti garde sa langue et son texte). Renvoie true si c'est enregistré.
export async function choisirLangueVoucher(x, code) {
  try {
    const dossierId = x.reservation.dossier_id;
    const cibles = etat.db.reservations.filter((y) => y.dossier_id === dossierId && (y.id === x.reservation.id || !(y.details && y.details.envois && y.details.envois.client)));
    for (const y of cibles) if (((y.details || {}).langue_voucher || "") !== code) await modifier("reservations", y.id, { details: { ...(y.details || {}), langue_voucher: code } });
    return true;
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
}
// Le message au client sous le voucher ou la Booking confirmation, en anglais, de l'entreprise ouverte : son message « voucher » (modèles de
// Jérémy du 22.11.2026, message-voucher-calc.mjs), sinon sa « confirmation ». Rempli d'après le dossier seulement. Sert à copier, au lien
// WhatsApp, au message sous l'image envoyée dans la conversation (voucher-whatsapp.mjs) et aux cartes « Voucher » de l'Assistant.
export function messageClientVoucher(x, { textesAJour = false } = {}) {
  const r = x.reservation;
  // La langue du voucher (V3) : le message, l'image et le nom du fichier sortent dans la même. Un voucher déjà parti garde les textes d'alors.
  const langue = langueDeLaReservation(r);
  const figee = sourcesVoucher(r, x.prestation || null);
  const t = textesVoucher(reglages(), langue, !textesAJour && figee.langue === langue ? figee.textes : null);
  const dossier = etat.db.dossiers.find((d) => d.id === r.dossier_id) || {};
  const client = etat.db.clients.find((c) => c.id === dossier.client_id) || {};
  const partenaire = partenaireDe(r.partenaire_id);
  const res = resumeDossier(dossier.id) || {};
  const devise = deviseDe(res.devise, reglages().devise, contexteOrg().devise);
  const nomEntreprise = (reglages().emetteur || {}).nom || (entiteActive() || {}).nom || "";
  // Le pickup vient de la réservation seulement, comme le voucher l'imprime (pickupInclus) : jamais l'hôtel de la fiche client.
  const src = sourcesVoucher(r, x.prestation || null);
  const trajet = !!src.trajet;
  // Ramassage partagé chez Secret (29.11.2026) : « around 08:00 » et la phrase sur le chauffeur, comme la ligne du voucher (voucher.mjs).
  // Pas sous la Booking confirmation d'un taxi indépendant (estBookingSecret) : l'image donne l'heure ferme, le message aussi (R383-04).
  const partage = pickupEnviron(reglages()) && !estBookingSecret(r, x.type, reglages()) && ramassagePartage({ type: x.type, prestation: src.prestation, reservation: r, trajet: src.trajet });
  // Le paiement de ce service (acompte versé sur un service payé sur place compris) : le reste à payer est le sien, pas celui du dossier.
  // Un service sur place sans acompte imputé n'annonce aucun montant ; un reste du dossier négatif (trop-perçu) n'en annonce pas non plus.
  const pay = paiementDuService(r, { resume: res });
  const paiement = pay.statut;
  const message = messageVoucher({
    pour: "client",
    prenom: client.prenom || "",
    gabarit: gabaritVoucherLangue((reglages().messages || []).filter((m) => m && m.corps), messagesDefautPour(reglages()), langue, t, estBookingConfirmation(r, x.type, reglages())),
    vars: { ...variablesMessage({ reservation: r, client, dossier, partenaire: partenaire || {}, entreprise: { ...coordonnees(reglages()), nom: nomEntreprise, telephone: (reglages().emetteur || {}).telephone || "", lien_avis: ((reglages().emetteur || {}).lien_avis || "").trim(), devise }, langue }), ...variablesVoucher({ reservation: r, type: x.type, trajet, partage, mot: t("environ"), phrase: t("phrase_ramassage"), paiement, solde: pay.surPlace || pay.verse !== null ? pay.reste : res.reste > 0 ? res.reste : null, devise, entreprise: nomEntreprise, chauffeur: t("m_paiement"), langue, t }), ...pickupImpose(x, { trajet, partage, langue, t, textesAJour }) },
  });
  return sansLignesVides(message);
}

// L'atelier des vouchers peut imposer « around » (ou l'interdire) : la ligne de pickup du message dit alors la même heure que le voucher.
// La phrase sur les autres clients ne suit que le vrai ramassage partagé (`partage`). Rien d'imposé : rien ne change.
function pickupImpose(x, { trajet, partage, langue, t, textesAJour }) {
  const r = x.reservation;
  const { environ } = dispositionAffichee(x, { textesAJour });
  if (!environ) return {};
  const sans = (cle) => (cle === "phrase_ramassage" && !partage ? "" : t(cle));
  return { pickup: variablesVoucher({ reservation: r, type: x.type, trajet, partage: environ === "toujours", mot: t("environ"), phrase: sans("phrase_ramassage"), langue, t: sans }).pickup };
}

// `avantNavigation` (espace unifié, migration 63) : appelé à la fermeture de la fenêtre, avant toute navigation (retour dans l'entreprise de
// la conversation de l'Assistant).
// `depuisConversation` (WA-15, vague 2 de WhatsApp) : ouverte depuis une conversation WhatsApp du client, la fenêtre n'a qu'un envoi
// principal, « Envoyer dans la conversation » ; le partage, l'image et le PDF passent sous « Autres façons d'envoyer ».
export function envoyerVoucher(x, { avantNavigation = null, depuisConversation = false } = {}) {
  const r = x.reservation;
  const dossier = etat.db.dossiers.find((d) => d.id === r.dossier_id) || {};
  const client = etat.db.clients.find((c) => c.id === dossier.client_id) || {};
  const numero = x.numero || numeroVoucher(dossier.ref || "", x.index);
  const taxi = estTaxi(reglages());
  const booking = estBookingConfirmation(r, x.type, reglages());
  const nomFichierCourant = () => nomFichierLangue(x.numero || numero, nomClient(client), booking, textesVoucher(reglages(), langueDeLaReservation(x.reservation)));
  // Le titre suit le modèle : « Booking confirmation … » pour Taxi et les transferts de Secret payés au chauffeur.
  const titreVoucher = booking ? tr("Confirmation de réservation {numero}", { numero }) : tr("Voucher {numero}", { numero });
  const telClient = chiffres(client.telephone);
  // « Renvoyer avec les textes à jour » : choisi dans cette fenêtre, rien n'est écrit avant que l'envoi soit noté (R447-25).
  let textesAJour = false;
  const message = { client: messageClientVoucher(x) };
  // La conversation WhatsApp du client, si elle existe : l'image peut y partir depuis Gestion (voucher-whatsapp.mjs). Sinon, rien de plus.
  const conversation = conversationPourVoucher(x);
  // Fenêtre de 24 h ouverte : l'envoi direct est le geste principal ; fermée, le partage de l'image le reste (relecture de la PR 362).
  const directOuvert = envoiDirectOuvert(conversation);
  const unSeulEnvoi = depuisConversation && !!conversation && directOuvert;
  // Un envoi principal ; le reste replié (WA-15), seulement quand la fenêtre est ouverte et la conversation connue.
  const poserActions = (...boutons) => {
    const liste = boutons.filter(Boolean);
    if (!unSeulEnvoi) return actions.replaceChildren(...liste);
    const [premier, ...autres] = liste;
    for (const b of autres) if (b.classList && b.classList.contains("principal")) (b.classList.remove("principal"), b.classList.add("secondaire"));
    actions.replaceChildren(premier, autres.length ? h("details", { class: "envoi-autres" }, h("summary", null, tr("Autres façons d'envoyer")), h("div", { class: "actions envoi-actions" }, ...autres)) : "");
  };
  // Sans conversation WhatsApp du client, boutonVoucherWhatsApp rend null : replaceChildren l'écrivait « null » à côté des boutons (vu le 26.11.2026).
  // La conversation WhatsApp du client est connue : l'envoi direct est le geste principal, le partage et l'image passent en secondaire (audit mobile n° 33).
  const boutonConversation = () => boutonVoucherWhatsApp({ x, conversation, fichier: () => fichier, legende: () => message.client, noter: () => noter("client", "gestion"), classe: directOuvert ? "principal" : "secondaire", libelle: unSeulEnvoi ? tr("Envoyer dans la conversation") : tr("Envoyer depuis Gestion (WhatsApp)") }) || "";
  const principalSiSeul = () => (directOuvert ? "secondaire" : "principal");

  const liste = h("ul", { class: "bandeau-info avertissements-voucher", role: "status" }, controlesVoucher(r, client, x.type || "").map((c) => h("li", null, tr(AVERTISSEMENTS[c]))));
  // Les lignes qui touchent à l'argent, à l'heure ou au lieu, masquées dans l'atelier : redites avant l'envoi.
  const masquees = h("p", { class: "bandeau-info", role: "status", id: "voucher-lignes-masquees", hidden: true });
  const majMasquees = () => {
    const modele = estBookingConfirmation(x.reservation, x.type, reglages()) ? "confirmation" : x.type;
    const quoi = essentiellesMasquees(dispositionAffichee(x, { textesAJour }), modele, { taxi }).map((t) => tr(t));
    masquees.hidden = !quoi.length;
    masquees.textContent = quoi.length ? tr("Ce voucher n'affiche pas : {liste}. Réglage de l'écran « Composer les vouchers ».", { liste: quoi.join(" ; ") }) : "";
  };
  // D20 et D19 : le lieu manque (le voucher ne part pas) ou le client n'a pas de numéro (« Prévenu par l'hôtel »). Tout est dans voucher-envoi-blocage.mjs, chargé à la demande.
  const extra = h("div", { class: "envoi-extra" });
  const contexte = () => ({ AVERTISSEMENTS, x, client, apercu, actions, zone, extra, liste, secours, ferme: () => ferme, redessiner: () => (langueChangee = true), relancer: () => relireVoucher() && fabriquer() });
  // Le module du blocage ne se charge pas (hors ligne, mise à jour en cours) : l'erreur est dite, rien ne part (aucun bouton d'envoi n'est posé) et les suites n'ont lieu qu'à son arrivée.
  const lazy = () => import("./voucher-envoi-blocage.mjs").catch((err) => (toast(err.message, true), new Promise(() => {})));
  // La langue du voucher (V3) : celle du client ou du dossier, changeable ici ; le message, l'image et le fichier la suivent.
  const choixLangue = h("select", { id: "voucher-langue", disabled: !peut("dossiers.ecrire") || undefined }, LANGUES_VOUCHER.map((l) => h("option", { value: l.code }, l.nom)));
  const noteLangue = h("p", { class: "aide", id: "voucher-langue-note" });
  // Textes changés dans les réglages depuis l'envoi : proposés « à jour » au renvoi, après une confirmation qui dit ce qui va changer.
  const blocTextes = h("div", { class: "ecart-facture", role: "status", id: "voucher-textes-perimes", hidden: true });
  let confirmerTextes = false;
  // Relit le voucher (après un choix de langue ou de textes) : s'il n'existe plus (service annulé ou supprimé dans un autre onglet), le dit clairement au lieu de
  // laisser l'ancienne image (R447-28). Renvoie true quand il est relu.
  const relireVoucher = () => {
    const frais = vouchersDuDossier(dossier.id);
    const moi = frais.find((y) => y.reservation.id === r.id);
    if (!moi) {
      extra.replaceChildren();
      fichier = null;
      fichiersTous = null;
      apercu.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Ce service n'existe plus ou n'a plus de voucher : fermez cette fenêtre et rouvrez le dossier.")));
      // Plus d'image, donc plus de bouton d'envoi, de copie ni d'enregistrement : la zone d'actions se vide avec l'image (R447-30).
      actions.replaceChildren();
      aide.textContent = "";
      choixLangue.disabled = true;
      blocTextes.hidden = true;
      return false;
    }
    Object.assign(x, moi);
    freres = frais;
    fichiersTous = null;
    boutonTous.hidden = true;
    statutTous.hidden = freres.length < 2;
    message.client = messageClientVoucher(x, { textesAJour });
    zone.effacer();
    return true;
  };
  const majTextes = () => {
    const ecrit = peut("dossiers.ecrire");
    const liste = ecrit ? textesPerimes(x) : [];
    blocTextes.hidden = !textesAJour && !liste.length;
    if (blocTextes.hidden) return blocTextes.replaceChildren();
    const annuler = () => {
      textesAJour = false;
      confirmerTextes = false;
      if (relireVoucher()) fabriquer();
      majTextes();
    };
    // Choisi : le voucher partira avec les textes d'aujourd'hui. Rien n'est écrit avant que l'envoi soit noté ; fermer la fenêtre sans envoyer laisse le voucher tel que le client l'a reçu.
    if (textesAJour) return blocTextes.replaceChildren(h("p", null, tr("Ce voucher partira avec les textes d'aujourd'hui. Rien n'est enregistré avant l'envoi : si vous fermez la fenêtre sans envoyer, il garde ses textes d'alors.")), h("button", { type: "button", class: "secondaire", onclick: annuler }, tr("Annuler")));
    if (!confirmerTextes) return blocTextes.replaceChildren(h("p", null, liste.includes("mise_en_page") ? tr("Les textes ou les lignes de ce voucher ont changé dans les réglages depuis son envoi : il garde ceux d'alors.") : tr("Les textes de ce voucher ont changé dans les réglages depuis son envoi : il garde ceux d'alors.")), h("button", { type: "button", class: "secondaire", onclick: () => ((confirmerTextes = true), majTextes()) }, tr("Renvoyer avec les textes à jour")));
    // La confirmation remplace le bouton touché : « Confirmer » ne se débloque qu'après un court délai (un double tap ne la passe pas) et le focus reste sur le texte, sans remonter la page (R447-26).
    const texte = h("p", { tabindex: "-1" }, tr("Les textes de ce voucher seront remplacés par ceux d'aujourd'hui au moment de l'envoi."));
    const confirmer = h("button", { type: "button", class: "principal", disabled: true, onclick: () => {
      textesAJour = true;
      confirmerTextes = false;
      if (relireVoucher()) fabriquer();
      majTextes();
    } }, tr("Confirmer"));
    setTimeout(() => (confirmer.disabled = false), 800);
    blocTextes.replaceChildren(texte, h("div", { class: "actions" }, confirmer, h("button", { type: "button", class: "secondaire", onclick: () => ((confirmerTextes = false), majTextes()) }, tr("Annuler"))));
    texte.focus({ preventScroll: true });
  };
  const replis = h("ul", { class: "bandeau-info avertissements-voucher", role: "status", id: "voucher-langue-replis" });
  const majLangue = () => {
    const langue = langueDeLaReservation(x.reservation);
    choixLangue.value = langue;
    const origine = origineLangue({ reservation: x.reservation, voisines: etat.db.reservations.filter((y) => y.dossier_id === dossier.id && y.id !== x.reservation.id), regl: reglages() });
    noteLangue.textContent = origine === "choisie" ? tr("Langue choisie pour ce dossier. Les vouchers déjà partis gardent la leur.") : origine === "envoyee" ? tr("Langue du premier envoi. Un autre choix fait repasser le voucher « à renvoyer ».") : origine === "dossier" ? tr("Langue choisie pour une autre réservation de ce dossier.") : tr("Langue par défaut de l'entreprise. Choisir une autre langue l'enregistre pour ce dossier.");
    // Ce que le voucher dans cette langue imprime tel que le catalogue l'écrit : dit avant l'envoi (replisLangue, voucher-envoi-blocage.mjs, chargé à la demande).
    lazy().then((m) => {
      const liste = m.replisLangue(x, langue);
      replis.replaceChildren(...liste.map((t) => h("li", null, t)));
      replis.hidden = !liste.length;
    });
  };
  const apercu = h("div", { class: "envoi-apercu", "aria-live": "polite" }, h("p", { class: "aide" }, tr("Préparation de l'image…")));
  const actions = h("div", { class: "actions envoi-actions" });
  const aide = h("p", { class: "aide" });
  let fichier = null;
  const zone = zoneEnvoi({ fichiers: () => (fichier ? [fichier] : []) });

  // Image ou PDF enregistrés pour un envoi hors de WhatsApp (e-mail, autre messagerie, depuis un ordinateur) : rien n'est noté tout seul, la
  // personne dit elle-même que le voucher est parti (contrôle du 17.11.2026, D5). Un renvoi garde le numéro du premier envoi.
  const gesteNoterManuel = () => {
    if (!peut("dossiers.ecrire")) return null;
    const v = vouchersDuDossier(r.dossier_id).find((y) => y.reservation.id === r.id);
    const modifie = !!(v && v.envoi && v.envoi.modifie);
    return h("button", { class: "secondaire", type: "button", onclick: () => noter("client", "manuel") }, modifie ? tr("Marquer renvoyé") : tr("Marquer envoyé au client"));
  };
  const proposerNoterManuel = () => {
    const b = gesteNoterManuel();
    if (b) zone.succes({ titre: tr("Une fois le voucher parti chez le client (e-mail, autre messagerie), notez-le ici."), boutons: [b] });
  };
  const enregistrerImage = () => enregistrer([fichier]);
  // Le bouton « Enregistrer l'image » du bas propose ensuite de noter l'envoi ; ailleurs (zone d'erreur, consignes WhatsApp) il ne fait qu'enregistrer.
  const enregistrerEtProposer = () => (enregistrerImage(), proposerNoterManuel());

  // Note l'envoi des vouchers `reservations` à `pour` (« client » ou « partenaire ») si le geste a abouti (`issue`, voir envoiANoter).
  // La fiche se redessine à la fermeture de la fenêtre, pour ne pas bouger la page pendant qu'on colle l'image (ou à la fin de l'écriture si
  // la fenêtre est déjà fermée).
  let note = false;
  async function noter(pour, issue, reservations = [r]) {
    if (!peut("dossiers.ecrire")) return;
    const date = aujourdhui();
    let n = 0;
    for (const y of reservations) {
      const courante = etat.db.reservations.find((z) => z.id === y.id) || y;
      // Textes figés retirés par « Renvoyer avec les textes à jour » : le renvoi du même jour les fige de nouveau (R447-23).
      const modifie = !!((vouchersDuDossier(courante.dossier_id).find((v) => v.reservation.id === courante.id) || {}).envoi || {}).modifie || (textesAJour && y.id === r.id);
      const cible = envoiANoter({ pour, issue, envois: courante.details && courante.details.envois, date, modifie });
      if (!cible) continue;
      if (!(await noterEnvoi(courante, cible, date, { textesAJour: textesAJour && courante.id === r.id }))) break;
      n++;
    }
    if (!n) return;
    note = true;
    // Les textes d'aujourd'hui viennent d'être figés avec l'envoi : le choix est consommé, les écrans qui montrent ce voucher se redessinent (R447-25).
    if (textesAJour) {
      textesAJour = false;
      langueChangee = true;
      window.dispatchEvent(new CustomEvent("gestion:voucher-langue", { detail: { dossier_id: dossier.id, reservation_id: r.id } }));
      const moi = vouchersDuDossier(dossier.id).find((y) => y.reservation.id === r.id);
      if (moi) Object.assign(x, moi);
      majTextes();
    }
    // Fenêtre déjà fermée pendant l'écriture : la fiche se redessine maintenant.
    if (ferme) naviguer(location.hash);
    toast(tr("Envoi au client noté dans le dossier."));
  }
  // Ce qui reste possible quand l'image ne peut pas partir toute seule : l'enregistrer, copier le message, et seulement si on le dit
  // clairement, ouvrir WhatsApp avec le message seul.
  // Destinataires qui ont un message à envoyer : le client, et le prestataire quand son message existe (il porte le prix payé par le client).
  // Le client seulement : Anaïs écrit elle-même aux prestataires (Jérémy, 14.11.2026).
  const messages = () => [["client", tr("client"), telClient]];
  const boutonsCopie = () => messages().map(([pour, nom]) => h("button", { class: "lien", type: "button", onclick: () => copierTexte(message[pour]) }, messages().length > 1 ? tr("Copier le message : {nom}", { nom }) : tr("Copier le message")));
  // Toujours à l'écran, dans tous les cas (même pendant la préparation et même quand tout le reste échoue) : enregistrer l'image et copier le message.
  const secours = ({ principal = false } = {}) => [
    h("button", { class: principal ? "principal" : "secondaire", type: "button", disabled: !fichier, onclick: enregistrerEtProposer }, tr("Enregistrer l'image")),
    ...boutonsCopie(),
  ];
  // Dans le cadre d'état : WhatsApp avec le message seul, étiqueté sans ambiguïté, jamais ouvert tout seul.
  const boutonsRepli = () => messages().map(([pour, nom, tel]) => h("a", { class: "bouton secondaire", href: lienWhatsApp(tel, message[pour]), target: "_blank", rel: "noopener" }, messages().length > 1 ? tr("Ouvrir WhatsApp ({nom}) avec le message seul, sans l'image", { nom }) : tr("Ouvrir WhatsApp avec le message seul, sans l'image")));

  // Partage natif : appelé directement par le tap, l'image est déjà prête (sinon le navigateur refuse, NotAllowedError).
  // `pour` : le destinataire du bouton touché ; sans destinataire connu, rien n'est noté.
  async function partagerImage(pour) {
    zone.effacer();
    const res = await partager([fichier]);
    if (res === "ok") return noter(pour, "partage");
    if (res === "annule") return;
    zone.echec({ titre: tr("Le partage a échoué : l'image n'est pas partie, enregistrez-la puis joignez-la dans WhatsApp."), erreur: res.erreur, boutons: boutonsRepli() });
  }

  // Ordinateur : l'image est copiée dans le presse-papiers (et on le vérifie), puis la conversation du numéro s'ouvre ; la personne colle l'image
  // avec Cmd+V ou Ctrl+V. Le message est déjà écrit dans la conversation. Si la copie échoue, on le dit avec la raison et rien ne s'ouvre tout seul.
  async function envoyerOrdinateur(pour, { ouvrir = true } = {}) {
    zone.effacer();
    const res = await copierImage(fichier);
    const tel = telClient;
    const lien = lienWhatsApp(tel, message[pour]);
    const nom = tr("le client");
    if (!res.ok) {
      zone.echec({
        titre: tr("L'image n'a pas pu être copiée ({raison}) : enregistrez-la, puis joignez-la dans WhatsApp.", { raison: res.raison }),
        erreur: res.erreur,
        boutons: [
          h("button", { class: "secondaire", type: "button", onclick: () => envoyerOrdinateur(pour) }, tr("Réessayer la copie")),
          h("a", { class: "bouton secondaire", href: lien, target: "_blank", rel: "noopener" }, tr("Ouvrir WhatsApp avec le message seul, sans l'image")),
        ],
      });
      return;
    }
    // window.open renvoie null quand le navigateur bloque l'onglet (fréquent après une attente) : on le dit au lieu d'annoncer une ouverture qui n'a pas eu lieu.
    const fenetre = ouvrir ? window.open(lien, "_blank") : {};
    if (fenetre && ouvrir) {
      fenetre.opener = null;
      noter(pour, "conversation");
    }
    zone.succes({
      titre: tr("Image copiée. Dans WhatsApp, collez-la avec {raccourci}.", { raccourci: raccourci() }),
      etapes: [
        !ouvrir ? tr("Ouvrez la conversation avec {nom} avec le bouton « Ouvrir WhatsApp ».", { nom }) : fenetre ? tr("La conversation avec {nom} s'ouvre dans un nouvel onglet. Sinon, utilisez le bouton « Ouvrir WhatsApp ».", { nom }) : tr("Le navigateur a bloqué l'ouverture de l'onglet : cliquez sur « Ouvrir WhatsApp » pour ouvrir la conversation avec {nom}.", { nom }),
        tr("Cliquez dans la zone de message, collez l'image avec {raccourci}, puis envoyez-la.", { raccourci: raccourci() }),
        tr("Le message est déjà écrit dans la conversation : envoyez-le ensuite."),
      ],
      boutons: [
        h("a", { class: "bouton principal", href: lien, target: "_blank", rel: "noopener", onclick: () => noter(pour, "conversation") }, tr("Ouvrir WhatsApp")),
        h("button", { class: "secondaire", type: "button", onclick: () => envoyerOrdinateur(pour, { ouvrir: false }) }, tr("Copier l'image de nouveau")),
        h("button", { class: "secondaire", type: "button", onclick: () => copierTexte(message[pour]) }, tr("Copier le message")),
        h("button", { class: "secondaire", type: "button", onclick: enregistrerImage }, tr("Enregistrer l'image")),
      ],
    });
  }

  // Plusieurs images ne tiennent pas dans le presse-papiers : on les copie une à une, chaque image à son tour, avec l'état à l'écran.
  async function copierUne(f) {
    const res = await copierImage(f);
    const boutons = fichiersTous.map((g) => h("button", { class: g === f && res.ok ? "principal" : "secondaire", type: "button", onclick: () => copierUne(g) }, tr("Copier : {nom}", { nom: g.name })));
    const tousEnregistrer = h("button", { class: "secondaire", type: "button", onclick: () => enregistrer(fichiersTous) }, tr("Enregistrer toutes les images"));
    if (!res.ok) return zone.echec({ titre: tr("L'image n'a pas pu être copiée ({raison}) : enregistrez les images, puis joignez-les dans WhatsApp.", { raison: res.raison }), erreur: res.erreur, boutons: [h("button", { class: "principal", type: "button", onclick: () => enregistrer(fichiersTous) }, tr("Enregistrer toutes les images"))] });
    zone.succes({ titre: tr("Image copiée : {nom}. Collez-la avec {raccourci}.", { nom: f.name, raccourci: raccourci() }), etapes: [tr("Collez l'image dans la conversation WhatsApp et envoyez-la."), tr("Revenez ici et copiez l'image suivante.")], boutons: [...boutons, tousEnregistrer] });
  }

  // Tous les vouchers du dossier dans une seule conversation : les images se préparent en arrière-plan, puis un seul tap les envoie.
  // Le partage doit partir d'un tap, pas après plusieurs secondes de calcul : d'où le bouton qui n'apparaît actif qu'une fois tout prêt.
  let freres = vouchersDuDossier(dossier.id);
  // Pendant la préparation, un texte d'état et pas un bouton grisé (audit mobile n° 33) ; le bouton apparaît une fois les images prêtes.
  const boutonTous = h("button", { class: "secondaire", type: "button", hidden: true });
  const statutTous = h("p", { class: "aide envoi-statut", role: "status", hidden: freres.length < 2 });
  let fichiersTous = null;
  let ferme = false; // fenêtre fermée : on arrête de fabriquer des images dont personne ne se servira
  async function preparerTous() {
    // Tous les vouchers du dossier partent d'un trait : si l'un d'eux n'a pas de lieu, aucun ne part ainsi (D20) et on dit lequel.
    const dit = (await lazy()).freresBloques(freres, client);
    if (dit) return void ((statutTous.hidden = false), (statutTous.textContent = dit));
    const fichiers = [];
    for (const [i, y] of freres.entries()) {
      if (ferme) return;
      statutTous.textContent = tr("Préparation des vouchers {i} sur {n}…", { i: i + 1, n: freres.length });
      const blob = y.reservation.id === r.id && fichier ? fichier : await imageVoucher(y);
      fichiers.push(new File([blob], nomFichierLangue(y.numero || numeroVoucher(dossier.ref || "", y.index), nomClient(client), estBookingConfirmation(y.reservation, y.type, reglages()), textesVoucher(reglages(), langueDeLaReservation(y.reservation))), { type: "image/png" }));
    }
    fichiersTous = fichiers;
    statutTous.hidden = true;
    boutonTous.hidden = freres.length < 2;
    const chemin = moyen(fichiers);
    boutonTous.textContent = chemin === "natif" ? tr("Partager les {n} vouchers du dossier", { n: freres.length }) : chemin === "ordinateur" ? tr("Copier les {n} images une à une", { n: freres.length }) : tr("Enregistrer les {n} images du dossier", { n: freres.length });
  }
  boutonTous.addEventListener("click", async () => {
    if (!fichiersTous) return;
    zone.effacer();
    const chemin = moyen(fichiersTous);
    if (chemin === "ordinateur") {
      zone.succes({ titre: tr("Choisissez l'image à copier, puis collez-la dans la conversation."), boutons: [...fichiersTous.map((g) => h("button", { class: "secondaire", type: "button", onclick: () => copierUne(g) }, tr("Copier : {nom}", { nom: g.name }))), h("button", { class: "secondaire", type: "button", onclick: () => enregistrer(fichiersTous) }, tr("Enregistrer toutes les images"))] });
      return;
    }
    if (chemin !== "natif") return enregistrer(fichiersTous);
    const res = await partager(fichiersTous);
    // Tous les vouchers dans une seule conversation : c'est celle du client (chaque prestataire n'a que le sien).
    if (res === "ok") return noter("client", "partage", freres.map((y) => y.reservation));
    if (res === "annule") return;
    zone.echec({ titre: tr("Le partage a échoué : les images ne sont pas parties, enregistrez-les puis joignez-les dans WhatsApp."), erreur: res.erreur, boutons: [h("button", { class: "principal", type: "button", onclick: () => enregistrer(fichiersTous) }, tr("Enregistrer les images")), ...boutonsCopie()] });
  });

  function afficherActions() {
    const chemin = moyen([fichier]);
    const destinataires = [["client"]];
    const imprimer = window.matchMedia("(hover: hover)").matches ? [h("button", { class: "lien", type: "button", onclick: () => (imprimerVoucher(x, { textesAJour }), proposerNoterManuel()) }, tr("PDF"))] : [];
    if (chemin === "natif") {
      // La liste de partage du téléphone choisit l'application et le contact, l'image y est jointe. Sans prestataire, un seul bouton évident ;
      // avec un prestataire, un bouton par destinataire, pour noter à qui le voucher est parti.
      poserActions(
        boutonConversation(),
        ...(destinataires.length === 1
          ? [h("button", { class: principalSiSeul(), type: "button", onclick: () => partagerImage("client") }, tr("Partager l'image du voucher"))]
          : destinataires.map(([pour], i) => h("button", { class: i === 0 ? "principal" : "secondaire", type: "button", onclick: () => partagerImage(pour) }, pour === "client" ? tr("Partager : client") : tr("Partager : client")))),
        boutonTous,
        statutTous,
        ...secours(),
        ...imprimer
      );
      aide.textContent = tr("La liste de partage s'ouvre avec l'image : choisissez WhatsApp, puis le contact. Le message se copie à part, à coller sous l'image si vous le voulez.");
    } else if (chemin === "ordinateur") {
      poserActions(
        boutonConversation(),
        ...destinataires.map(([pour], i) => h("button", { class: i === 0 ? principalSiSeul() : "secondaire", type: "button", onclick: () => envoyerOrdinateur(pour) }, tr("Envoyer sur WhatsApp"))),
        ...(partageFichiers([fichier]) ? [h("button", { class: "secondaire", type: "button", onclick: () => partagerImage(destinataires.length === 1 ? "client" : undefined) }, tr("Partager avec le système"))] : []),
        boutonTous,
        statutTous,
        ...secours(),
        ...imprimer
      );
      aide.textContent = tr("Un lien WhatsApp ne peut pas joindre d'image : l'image est copiée, puis la conversation s'ouvre et vous la collez avec {raccourci}. Sans numéro, WhatsApp propose de choisir le contact.", { raccourci: raccourci() });
    } else {
      // Téléphone dont le navigateur ne partage pas de fichier : on le dit tout de suite, sans ouvrir WhatsApp avec un texte seul.
      poserActions(boutonConversation(), ...secours({ principal: !directOuvert }), boutonTous, statutTous, ...imprimer);
      aide.textContent = tr("Appuyez longuement sur l'image pour l'enregistrer dans Photos, puis joignez-la dans WhatsApp.");
      // L'envoi depuis Gestion reste possible : pas d'alerte « ce navigateur ne peut pas » qui ferait croire le contraire (relecture de la PR 362).
      if (!directOuvert) zone.echec({ titre: tr("Ce navigateur ne peut pas joindre l'image : enregistrez-la, puis joignez-la dans WhatsApp (Safari le fait d'un tap)."), boutons: boutonsRepli() });
    }
    lazy().then((m) => m.prevenirFenetre(contexte()));
  }

  // Dès l'ouverture (si le lieu ne manque pas), le message se copie ; l'image s'enregistre dès qu'elle est prête.
  modal(
    titreVoucher,
    h(
      "div",
      { class: "modal-corps envoi-voucher" },
      x.envoi && x.envoi.modifie ? h("p", { class: "ecart-facture", role: "status" }, tr("Modifié depuis l'envoi du {date} : renvoyez cette version au client.", { date: formatDate(x.envoi.le) })) : null,
      liste,
      masquees,
      h("p", { class: "aide" }, [client.telephone ? `${nomClient(client)} ${client.telephone}` : nomClient(client)].filter(Boolean).join(" · ")),
      h("div", { class: "champ champ-langue-voucher" }, h("label", { for: "voucher-langue" }, tr("Langue du voucher")), choixLangue),
      noteLangue,
      replis,
      blocTextes,
      apercu,
      actions,
      aide,
      extra,
      zone.noeud
    ),
    {
      large: true,
      protege: false,
      ferme: () => {
        ferme = true;
        if (avantNavigation) avantNavigation();
        if (note || langueChangee) naviguer(location.hash);
      },
    }
  );

  // L'image se fabrique à l'ouverture et à chaque changement de langue : seule la dernière demande compte.
  let jeton = 0;
  // Après un changement de langue (ou un lieu saisi, ou « Prévenu par l'hôtel »), l'écran qui a ouvert la fenêtre (fiche du dossier, Assistant) se redessine
  // à la fermeture : ses images, ses boutons et ses pastilles repartent de la réservation à jour.
  let langueChangee = false;
  const fabriquer = () => {
    const moi = ++jeton;
    fichier = null;
    majMasquees();
    // Le lieu manque : voucher-envoi-blocage.mjs prend la fenêtre (bouton éteint, champ du lieu), sans image ; sinon l'image se fabrique.
    lazy().then((m) => moi === jeton && !ferme && !m.piloter(contexte()) && fabriquerImage(moi));
  };
  const fabriquerImage = (moi) => {
    apercu.replaceChildren(h("p", { class: "aide" }, tr("Préparation de l'image…")));
    imageVoucher(x, textesAJour ? { textesAJour: true } : undefined)
    .then((blob) => {
      if (moi !== jeton || ferme) return;
      fichier = new File([blob], nomFichierCourant(), { type: "image/png" });
      if (adresseApercu) URL.revokeObjectURL(adresseApercu);
      adresseApercu = URL.createObjectURL(blob);
      apercu.replaceChildren(h("img", { src: adresseApercu, alt: titreVoucher }));
      afficherActions();
      zone.maj();
      if (freres.length > 1) preparerTous().catch((err) => ((statutTous.hidden = true), zone.echec({ titre: tr("Les autres vouchers n'ont pas pu être préparés."), erreur: err })));
    })
    .catch((err) => {
      if (moi !== jeton) return;
      apercu.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("L'image n'a pas pu être fabriquée : {message}", { message: err.message })));
      zone.echec({ titre: tr("L'image n'a pas pu être fabriquée."), erreur: err });
      actions.replaceChildren(...boutonsCopie(), ...(window.matchMedia("(hover: hover)").matches && !dossiersSansDocuments([x.reservation]).length ? [h("button", { class: "secondaire", type: "button", onclick: () => imprimerVoucher(x) }, tr("PDF"))] : []));
    });
  };
  // Changer de langue : enregistré sur le dossier, puis le voucher, le message et l'image se refont dans la nouvelle langue.
  choixLangue.addEventListener("change", async () => {
    const code = choixLangue.value;
    choixLangue.disabled = true;
    const ok = await choisirLangueVoucher(x, code);
    if (ok) {
      langueChangee = true;
      // Les cartes de l'Assistant (et tout écran qui montre ce voucher en image) se refont tout de suite dans la nouvelle langue.
      window.dispatchEvent(new CustomEvent("gestion:voucher-langue", { detail: { dossier_id: dossier.id, reservation_id: r.id } }));
      // Une autre langue : les textes d'aujourd'hui sont ceux de cette langue, le choix « textes à jour » ne s'applique plus.
      textesAJour = false;
      if (relireVoucher()) fabriquer();
    }
    majLangue();
    // Le bandeau « Renvoyer avec les textes à jour » suit la langue d'aujourd'hui : il disparaît quand rien n'est périmé dans l'autre langue (R447-24).
    confirmerTextes = false;
    majTextes();
    choixLangue.disabled = !peut("dossiers.ecrire");
  });
  majLangue();
  majTextes();
  fabriquer();
}
