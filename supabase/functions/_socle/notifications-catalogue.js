// Catalogue des notifications de Gestion (lot L19, 29.11.2026) : le seul endroit où vivent les types, leurs défauts et leurs textes communs.
// La table notifications_types (migration 177) en est la copie côté base, pour notifier() et les déclencheurs : le test
// tests/gestion-notifications.test.js échoue si les deux divergent. Un type ajouté ici s'ajoute donc aussi dans une migration.
//
// Champs de chaque type :
//   categorie : groupe affiché dans les préférences (une préférence peut viser un type ou toute sa catégorie) ;
//   urgence   : « urgente » (push tout de suite, peut passer les heures de silence), « normale », « basse » ;
//   push, email : canaux allumés par défaut. Le centre (la cloche) reçoit toujours tout, sauf préférence contraire ;
//   fenetre   : secondes de regroupement. Un push normal attend la fin de la fenêtre et part en un seul message pour tout le groupe
//               (même appareil, même cle_groupe). 0 = au prochain passage du distributeur, une minute au plus ;
//   ttl       : secondes au bout desquelles un push pas encore parti n'a plus de sens (il est abandonné, la notification reste au centre) ;
//   absence   : secondes (facultatif) ; le push ne part que si l'outil n'est pas ouvert sous les yeux de la personne depuis ce délai ;
//   groupeType: vrai (facultatif) ; sur un appareil, les push dus de ce type partent ensemble, toutes cle_groupe confondues ;
//   resume    : titre du push qui regroupe n éléments, par langue.
// Le courriel figure au catalogue pour les préférences mais n'est pas encore envoyé : aucun canal de courriel n'est branché (L19).

const pluriel = (n, un, plusieurs) => (n > 1 ? plusieurs : un);

export const URGENCES = ["urgente", "normale", "basse"];
export const CANAUX = ["centre", "push", "email"];
// Langues de l'outil : un émetteur écrit au moins celles-ci. Une notification peut en porter d'autres (« th » pour le partenaire
// chauffeur, L34) : notifier({ langues: [...LANGUES, "th"], cible: { langue: "th", … } }). Un type qui en a besoin ajoute ce résumé.
export const LANGUES = ["fr", "en"];

export const CATALOGUE = {
  "site.demande_recue": {
    categorie: "site", urgence: "normale", push: true, email: false, fenetre: 120, ttl: 86400,
    resume: { fr: (n) => `${n} ${pluriel(n, "nouvelle demande", "nouvelles demandes")} du site`, en: (n) => `${n} new website ${pluriel(n, "request", "requests")}` },
  },
  "rappel.veille": {
    categorie: "rappel", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 21600,
    resume: { fr: (n) => `${n} rappels pour demain`, en: (n) => `${n} reminders for tomorrow` },
  },
  "rappel.lendemain": {
    categorie: "rappel", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 21600,
    resume: { fr: (n) => `${n} rappels pour aujourd'hui`, en: (n) => `${n} reminders for today` },
  },
  "rappel.h1": {
    categorie: "rappel", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 3600,
    resume: { fr: (n) => `${n} services dans l'heure`, en: (n) => `${n} services within the hour` },
  },
  "rappel.depart_demain": {
    categorie: "rappel", urgence: "normale", push: true, email: false, fenetre: 60, ttl: 21600,
    resume: { fr: (n) => `${n} départs demain`, en: (n) => `${n} departures tomorrow` },
  },
  "whatsapp.message_recu": {
    categorie: "whatsapp", urgence: "normale", push: false, email: false, fenetre: 120, ttl: 21600, groupeType: true,
    resume: { fr: (n) => `${n} nouveaux messages WhatsApp`, en: (n) => `${n} new WhatsApp messages` },
  },
  "whatsapp.conversation_attribuee": {
    categorie: "whatsapp", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} conversations vous sont attribuées`, en: (n) => `${n} conversations assigned to you` },
  },
  "whatsapp.envoi_echoue": {
    categorie: "whatsapp", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 21600,
    resume: { fr: (n) => `${n} envois WhatsApp en échec`, en: (n) => `${n} WhatsApp messages not sent` },
  },
  "assistant.reponse_terminee": {
    categorie: "assistant", urgence: "normale", push: true, email: false, fenetre: 30, ttl: 3600, absence: 30,
    resume: { fr: (n) => `${n} réponses de l'Assistant`, en: (n) => `${n} Assistant replies` },
  },
  "paiement.recu": {
    categorie: "paiement", urgence: "basse", push: false, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} paiements reçus`, en: (n) => `${n} payments received` },
  },
  "paiement.en_retard": {
    categorie: "paiement", urgence: "basse", push: false, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} paiements en retard`, en: (n) => `${n} overdue payments` },
  },
  "tache.due": {
    categorie: "tache", urgence: "normale", push: true, email: false, fenetre: 60, ttl: 43200,
    resume: { fr: (n) => `${n} tâches à faire aujourd'hui`, en: (n) => `${n} tasks due today` },
  },
  "quota.seuil": {
    categorie: "quota", urgence: "normale", push: true, email: true, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} seuils d'usage atteints`, en: (n) => `${n} usage thresholds reached` },
  },
  "quota.atteint": {
    categorie: "quota", urgence: "normale", push: true, email: true, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} limites d'usage atteintes`, en: (n) => `${n} usage limits reached` },
  },
  "abonnement.impaye": {
    categorie: "abonnement", urgence: "urgente", push: false, email: true, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes d'abonnement`, en: (n) => `${n} subscription alerts` },
  },
  "abonnement.restreint": {
    categorie: "abonnement", urgence: "urgente", push: false, email: true, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes d'abonnement`, en: (n) => `${n} subscription alerts` },
  },
  "version.nouvelle": {
    categorie: "version", urgence: "basse", push: false, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} nouvelles versions`, en: (n) => `${n} new versions` },
  },
  "amelioration.suivi": {
    categorie: "amelioration", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} demandes d'amélioration ont avancé`, en: (n) => `${n} improvement requests updated` },
  },
  // Migration 275 (lot Signaler, 06.12.2026) : un retour de l'équipe à l'éditeur, une précision de l'auteur, la réponse de l'éditeur. Les textes sont écrits par
  // les fonctions SQL des retours ; aucun mot du retour ne figure dans le push.
  "retour.recu": {
    categorie: "retour", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} nouveaux retours`, en: (n) => `${n} new reports` },
  },
  "retour.precision": {
    categorie: "retour", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} retours précisés`, en: (n) => `${n} reports updated` },
  },
  "retour.reponse": {
    categorie: "retour", urgence: "normale", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} réponses à vos retours`, en: (n) => `${n} answers to your reports` },
  },
  // Migration 290 (lot A) : un problème de l'Assistant noté, à l'éditeur seul. Textes écrits par la base, sans message ni nom de client.
  "retour.assistant": {
    categorie: "retour", urgence: "normale", push: true, email: false, fenetre: 120, ttl: 86400,
    resume: { fr: (n) => `${n} problèmes de l'Assistant à regarder`, en: (n) => `${n} Assistant problems to look at` },
  },
  "plateforme.budget": {
    categorie: "plateforme", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes de budget`, en: (n) => `${n} budget alerts` },
  },
  "plateforme.credit": {
    categorie: "plateforme", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes de crédit`, en: (n) => `${n} credit alerts` },
  },
  "plateforme.sauvegarde": {
    categorie: "plateforme", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes de sauvegarde`, en: (n) => `${n} backup alerts` },
  },
  // Migration 194 : une demande d'essai reçue par le formulaire public, pour l'éditeur seul. Ajouté par une migration après la 177.
  "plateforme.essai_demande": {
    categorie: "plateforme", urgence: "normale", push: true, email: false, fenetre: 60, ttl: 86400,
    resume: { fr: (n) => `${n} nouvelles demandes d'essai`, en: (n) => `${n} new trial requests` },
  },
  // R393-02 : le plafond du jour du formulaire d'essai est atteint, de vrais prospects peuvent être refusés. Une fois par fenêtre de 24 heures.
  "plateforme.essai_plafond": {
    categorie: "plateforme", urgence: "urgente", push: true, email: false, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes du formulaire d'essai`, en: (n) => `${n} trial form alerts` },
  },
  // Migration 242 : administration accordée, compte désactivé ou réactivé, lien de mot de passe créé pour une autre personne (alerter_compte).
  // Ne se coupe ni pour un rôle ni pour l'organisation, et va toujours au centre.
  "compte.acces_modifie": {
    categorie: "compte", urgence: "urgente", push: true, email: true, fenetre: 0, ttl: 86400,
    resume: { fr: (n) => `${n} alertes de compte`, en: (n) => `${n} account alerts` },
  },
};

// Pourquoi la personne reçoit la notification (colonne notifications.raison) : un code, lu par l'écran (L20) avec ces textes.
// « permission:<droit> » se lit avec le texte de « permission ».
export const RAISONS = {
  personne: { fr: "Vous êtes concerné", en: "You are involved" },
  responsable: { fr: "Vous êtes responsable du dossier", en: "You are in charge of this file" },
  attribuee: { fr: "La conversation vous est attribuée", en: "The conversation is assigned to you" },
  auteur: { fr: "Vous en êtes l'auteur", en: "You started it" },
  permission: { fr: "Votre rôle vous donne accès à ce sujet", en: "Your role gives you access to this" },
  administrateur: { fr: "Vous administrez l'organisation", en: "You manage the organisation" },
  plateforme: { fr: "Vous êtes l'éditeur de l'outil", en: "You publish the tool" },
};

export const typeConnu = (type) => Object.prototype.hasOwnProperty.call(CATALOGUE, type);
export const categories = () => [...new Set(Object.values(CATALOGUE).map((t) => t.categorie))];

// Titre d'un push qui regroupe n éléments, dans la langue de la personne (français par défaut).
export function titreResume(type, n, langue) {
  const t = CATALOGUE[type];
  if (!t) return `${n} notifications`;
  // Sans résumé dans sa langue : l'anglais pour une personne en thaï (lot L16, comme son interface), le français sinon.
  const l = t.resume[langue] ? langue : langue === "th" && t.resume.en ? "en" : "fr";
  return t.resume[l](n);
}

// Les lignes de notifications_types telles que la migration 177 doit les écrire (comparées par le test).
export function lignesCatalogue() {
  return Object.entries(CATALOGUE).map(([type, t]) => ({ type, categorie: t.categorie, urgence: t.urgence, push: t.push, email: t.email, fenetre: t.fenetre, ttl: t.ttl, absence: t.absence || 0, groupe_type: t.groupeType === true }));
}
