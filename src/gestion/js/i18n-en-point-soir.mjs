// Traductions anglaises du point du soir (22.11.2026), à part pour ne pas toucher le haut de i18n-en.mjs que d'autres travaux modifient.
// Fusionnées dans EN (i18n-en.mjs) : le test de i18n les voit comme les autres.
import { EN_V12 } from "./i18n-en-v12.mjs";

const EN_ANCIEN = {
  "Point du soir": "Evening check",
  "Ce qui part demain et ce qui attend encore. Rien ne part sans vous.": "What goes out tomorrow and what is still waiting. Nothing is sent without you.",
  "Message envoyé à {heure}": "Message sent at {heure}",
  "WhatsApp ouvert à {heure}": "WhatsApp opened at {heure}",
  "En démo, rien ne part : le message serait envoyé dans la conversation WhatsApp.": "In the demo nothing is sent: the message would go to the WhatsApp conversation.",
  "Message envoyé dans la conversation WhatsApp.": "Message sent in the WhatsApp conversation.",
  "WhatsApp sans réponse depuis plus de 12 h": "WhatsApp without a reply for over 12 h",
  "attend depuis {duree}": "waiting for {duree}",
  "à trier": "to sort",
  "Aucun client n'attend depuis plus de 12 h.": "No client has been waiting for over 12 h.",
  "Rien à préparer ici : cette entreprise ne suit ni réservations ni WhatsApp.": "Nothing to prepare here: this company tracks neither bookings nor WhatsApp.",
  "Heure de pickup à saisir ou illisible : aucun message préparé.": "Pickup time missing or unreadable: no message prepared.",
  "Lieu de pickup à saisir : aucun message préparé.": "Pickup place missing: no message prepared.",
  "Le message contiendrait le nom d'un partenaire : écrivez-le vous-même.": "The message would contain a partner's name: write it yourself.",
  "Aucun modèle « rappel » pour cette langue dans Messages : aucun message préparé.": "No \"reminder\" template for this language in Messages: no message prepared.",
  "À compléter sur la réservation avant le message : {liste}.": "To complete on the booking before the message: {liste}.",
  "Numéro du client à corriger : il manque l'indicatif du pays (+…).": "Client number to fix: the country code (+…) is missing.",
  "le service": "the service",
  "la dépose": "the drop-off",
  "Trace de l'envoi non enregistrée : {message}": "Sending record not saved: {message}",
  "Peut-être parti à {heure} : vérifiez dans WhatsApp": "Maybe sent at {heure}: check in WhatsApp",
  "Le rappel est peut-être déjà parti à {heure}. Vérifiez dans WhatsApp : l'envoyer quand même ?": "The reminder may already have gone at {heure}. Check in WhatsApp: send it anyway?",
  "Le rappel est déjà parti à {heure}. L'envoyer de nouveau ?": "The reminder already went at {heure}. Send it again?",
  "WhatsApp a déjà été ouvert pour ce rappel à {heure}. L'envoyer quand même ?": "WhatsApp was already opened for this reminder at {heure}. Send it anyway?",
  "Renvoyer quand même": "Send again anyway",
  "Ce matin": "This morning",
  "Rappel à {nom} dans le point du soir": "Reminder to {nom} in the evening check",
  // Motif en clair d'un refus du serveur (point du soir et « Proposer une excursion », 22.11.2026)
  "Le montant {montants} est égal à un prix d'achat. Modifiez le message, rien n'est parti.": "The amount {montants} equals a purchase price. Change the message, nothing was sent.",
  "Les montants {montants} sont égaux à des prix d'achat. Modifiez le message, rien n'est parti.": "The amounts {montants} equal purchase prices. Change the message, nothing was sent.",
  "Un montant du message est égal à un prix d'achat. Modifiez le message, rien n'est parti.": "An amount in the message equals a purchase price. Change the message, nothing was sent.",
  "{noms} est le nom d'un partenaire. Modifiez le message, rien n'est parti.": "{noms} is a partner's name. Change the message, nothing was sent.",
  "{noms} sont des noms de partenaires. Modifiez le message, rien n'est parti.": "{noms} are partners' names. Change the message, nothing was sent.",
  "Le montant {montants} est égal à un prix d'achat. {noms} est le nom d'un partenaire. Modifiez le message, rien n'est parti.": "The amount {montants} equals a purchase price. {noms} is a partner's name. Change the message, nothing was sent.",
  "Le montant {montants} est égal à un prix d'achat. {noms} sont des noms de partenaires. Modifiez le message, rien n'est parti.": "The amount {montants} equals a purchase price. {noms} are partners' names. Change the message, nothing was sent.",
  "Les montants {montants} sont égaux à des prix d'achat. {noms} est le nom d'un partenaire. Modifiez le message, rien n'est parti.": "The amounts {montants} equal purchase prices. {noms} is a partner's name. Change the message, nothing was sent.",
  "Les montants {montants} sont égaux à des prix d'achat. {noms} sont des noms de partenaires. Modifiez le message, rien n'est parti.": "The amounts {montants} equal purchase prices. {noms} are partners' names. Change the message, nothing was sent.",
  "Un montant du message est égal à un prix d'achat. {noms} est le nom d'un partenaire. Modifiez le message, rien n'est parti.": "An amount in the message equals a purchase price. {noms} is a partner's name. Change the message, nothing was sent.",
  "Un montant du message est égal à un prix d'achat. {noms} sont des noms de partenaires. Modifiez le message, rien n'est parti.": "An amount in the message equals a purchase price. {noms} are partners' names. Change the message, nothing was sent.",
  "Le montant {montants} est un prix de vente, mais aussi le net d'un autre service. Vérifiez avant d'envoyer.": "The amount {montants} is a selling price, but also the net of another service. Check before sending.",
  "Les montants {montants} sont des prix de vente, mais aussi les nets d'autres services. Vérifiez avant d'envoyer.": "The amounts {montants} are selling prices, but also the nets of other services. Check before sending.",
  "Un montant du message est un prix de vente, mais aussi le net d'un autre service. Vérifiez avant d'envoyer.": "An amount in the message is a selling price, but also the net of another service. Check before sending.",
  "Message à modifier avant l'envoi": "Message to change before sending",
  // Audit mobile, relecture de la PR 361 : aperçu de deux lignes sur téléphone et raison du bouton grisé.
};
// Les textes de la V12 (02.12.2026) vivent dans i18n-en-v12.mjs, fusionnés ici : aucune ligne dans la fin partagée de i18n-en.mjs.
export const EN_POINT_SOIR = { ...EN_V12, ...EN_ANCIEN };
