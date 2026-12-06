// Textes anglais du lot « Coque » (30.11.2026) : menu, recherche, écrans fermés par leur adresse, journal.
export const EN_COQUE = {
  // FI-10 : titres de groupe du menu qui ne répètent plus leur première entrée.
  Prestataires: "Suppliers",
  Pilotage: "Management",
  // FI-09 : aide du bas de la recherche.
  choisir: "select",
  ouvrir: "open",
  fermer: "close",
  // FI-16 : adresse d'un écran absent, fiche introuvable.
  "Cette adresse ne mène à aucun écran. Voici l'accueil.": "This address does not lead to any screen. Here is the home screen.",
  "Cet écran n'existe pas dans {entreprise}. Voici l'accueil.": "This screen does not exist in {entreprise}. Here is the home screen.",
  "Cet écran n'est pas ouvert à votre compte dans {entreprise}. Voici l'accueil.": "This screen is not open to your account in {entreprise}. Here is the home screen.",
  "{titre}. Voici l'accueil.": "{titre}. Here is the home screen.",
  "Fiche introuvable": "Record not found",
  // Refonte de la coque (06.12.2026) : barre du bas, « Dire ou coller », feuille Dire (dire.mjs).
  Dire: "Say",
  "Dire ou coller": "Say or paste",
  "Hors connexion : la feuille Dire n'est pas encore sur cet appareil. Elle s'ouvrira dès le retour du réseau.": "Offline: the Say sheet is not on this device yet. It will open once the network is back.",
  "Ce que l'Assistant a fait": "What the Assistant did",
  "La feuille Dire n'a pas pu s'ouvrir. Réessayez.": "The Say sheet could not open. Try again.",
  "Réponses tout de suite": "Instant answers",
  "Qui part demain ?": "Who leaves tomorrow?",
  "Qui doit encore payer ?": "Who still has to pay?",
  "Les départs d'aujourd'hui": "Today's departures",
  "Nouvelle course": "New ride",
  "Ce truc ne va pas": "Something is wrong",
  "Touchez le micro du clavier pour dicter": "Tap the keyboard microphone to dictate",
  "Pour {nom} : ce qui change…": "For {nom}: what changes…",
  "Un message à coller, ou ce qui change": "A message to paste, or what changes",
  Coller: "Paste",
  Pour: "For",
  "L'Assistant n'est pas allumé ici : les raccourcis ci-dessus marchent sans lui.": "The Assistant is not switched on here: the shortcuts above work without it.",
  "La réponse arrivera dans l'Assistant.": "The answer will arrive in the Assistant.",
  "Pas de connexion : rien ne part. Votre texte reste ici.": "No connection: nothing is sent. Your text stays here.",
  "Le navigateur ne donne pas le presse-papiers : touchez le champ longuement, puis « Coller ».": "The browser does not share the clipboard: press and hold the field, then “Paste”.",
  "Rien à coller : le presse-papiers est vide.": "Nothing to paste: the clipboard is empty.",
  "Le texte dépasse {n} caractères : raccourcissez-le.": "The text is longer than {n} characters: shorten it.",
  "Une autre demande à l'Assistant est en cours : attendez sa réponse, votre texte reste ici.": "Another request to the Assistant is in progress: wait for its answer, your text stays here.",
  "Vous :": "You:",
  "L'Assistant lit votre message…": "The Assistant is reading your message…",
  "C'est plus long que d'habitude. Vous pouvez fermer : la réponse arrivera dans l'Assistant.": "This is taking longer than usual. You can close: the answer will arrive in the Assistant.",
  "Fermer, la réponse viendra": "Close, the answer will come",
  "Demande annulée. Votre texte est resté ici.": "Request cancelled. Your text is still here.",
  "Ouvrir la conversation": "Open the conversation",
  "Dire autre chose": "Say something else",
};
// Clés déjà présentes dont la traduction était fausse pour l'usage qu'en fait la coque (seul appel : la touche de la recherche).
export const EN_COQUE_CORRIGE = {
  // La touche du clavier, pas une « entrée » : « Enter », comme sur le clavier anglais (FI-09).
  "Entrée": "Enter",
};
