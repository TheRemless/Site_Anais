// Traductions des textes neutres (lot L6) : invitations, réponses simulées de la demande de prix, libellés sans prénom d'une agence.
// Petit fichier chargé d'emblée par les modules qui écrivent dans la langue d'une autre personne (trDans, i18n.mjs), et ajouté au grand
// dictionnaire par la dernière ligne de i18n-en.mjs.
export const EN_NEUTRE = {
  "Votre accès à Gestion": "Your access to Gestion",
  "Votre mot de passe Gestion": "Your Gestion password",
  "Bonjour,": "Hello,",
  "Bonjour {nom},": "Hello {nom},",
  "Voici votre accès à Gestion. Ouvrez ce lien et choisissez votre mot de passe :": "Here is your access to Gestion. Open this link and choose your password:",
  "Ouvrez ce lien pour choisir un nouveau mot de passe pour Gestion :": "Open this link to choose a new password for Gestion:",
  "Le lien ne sert qu'une fois et expire vite.": "The link works once and expires soon.",
  "Seule l'administration de l'organisation peut faire ce geste.": "Only the organisation's administrators can do this.",
  "C'est le seul compte d'administration de l'organisation : donnez d'abord ce rôle à une autre personne.": "This is the organisation's only administrator account: give this role to another person first.",
  "Seul le rôle « {role} » peut faire ce geste.": "Only the “{role}” role can do this.",
  "C'est le seul compte avec le rôle « {role} » : donnez d'abord ce rôle à une autre personne.": "This is the only account with the “{role}” role: give this role to another person first.",
  "Nous ne proposons pas ce trajet, mais je peux me renseigner.": "We don't offer this route, but I can look into it for you.",
  "par enfant": "per child",
  " (le lendemain)": " (next day)",
  "Merci beaucoup pour votre message 😊 Voici les horaires et les tarifs de vos trajets :": "Thank you for your message 😊 Here are the times and prices for your transfers:",
  "Dites-moi quels horaires vous conviennent le mieux.": "Let me know which departure times suit you best.",
  "nombre de personnes": "number of people",
  "Réponse simulée (mode démo) : aucun appel à Claude.": "Simulated reply (demo mode): no call to Claude.",
  "Source simulée (démo)": "Simulated source (demo)",
  "Démo : le nom de l'hôtel contient le lieu.": "Demo: the hotel name contains the place.",
  "Démo : aucune source, le lieu reste à choisir.": "Demo: no source, the place is still to be chosen.",
  "Textes thaïs de l'écran simple": "Thai texts of the simple screen",
  "par adulte": "per adult",
};

// Textes remplacés par une version neutre, dont l'ancienne traduction reste écrite dans i18n-en.mjs : retirée à la fusion.
const REMPLACES = ["Textes thaïs de l'écran de Mook"];

// Ajoute ces traductions à `en` sans jamais remplacer une clé déjà là, et en retire les textes remplacés.
export function ajouterNeutre(en) {
  for (const [k, v] of Object.entries(EN_NEUTRE)) if (!(k in en)) en[k] = v;
  for (const k of REMPLACES) delete en[k];
}
