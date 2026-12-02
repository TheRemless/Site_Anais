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
};
// Clés déjà présentes dont la traduction était fausse pour l'usage qu'en fait la coque (seul appel : la touche de la recherche).
export const EN_COQUE_CORRIGE = {
  // La touche du clavier, pas une « entrée » : « Enter », comme sur le clavier anglais (FI-09).
  "Entrée": "Enter",
};
