// Le vocabulaire et les formats d'un voucher, par langue (V3, 02.12.2026) : mois, dates, heures, personnes, sièges, bagages, durées, pluriels.
// Une langue de plus (l'allemand) est une entrée de plus dans MOTS, avec sa table de phrases (textes-voucher-<langue>.mjs) : aucun code à écrire.
// Ces tables sont de la donnée. `{...}` : une variable remplacée par voucher-langue-calc.mjs.
// Les formats de l'anglais redonnent mot pour mot ceux d'avant le lot (tests/gestion-vouchers-instantane.test.js).

export const MOTS = {
  en: {
    mois: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    // « 10 December 2026 » (voucher) et « December 10th 2026 » (Booking confirmation, suffixe en exposant).
    date: "{j} {mois} {a}",
    dateOrdinale: "{mois} {j}{sfx} {a}",
    suffixes: { defaut: "th", fin: { 1: "st", 2: "nd", 3: "rd" }, sauf: [11, 12, 13], exact: {} },
    // « 11 am », « 2:30 pm », « 12 pm ».
    heure: { format: "12h", matin: "am", apres: "pm", pile: "{h} {ampm}", minutes: "{h}:{mm} {ampm}" },
    personnes: { adulte: ["adult", "adults"], enfant: ["child", "children"], bebe: ["baby", "babies"], liaison: ", ", siege: "{liste} ({sieges})" },
    sieges: { enfant: ["child seat", "child seats"], bebe: ["baby seat", "baby seats"], liaison: ", ", aucun: "no child seat needed" },
    // « 3 pieces of luggage » (avec les personnes), « 3 pieces » (ligne LUGGAGE), « luggage » (un oui sans nombre), « Yes ».
    bagages: { unite: ["piece", "pieces"], avecPersonnes: "{n} {unite} of luggage", seul: "{n} {unite}", oui: "luggage", ouiSeul: "Yes", liaison: " + " },
    // « about 3 hours » : le singulier va de singulier[0] à singulier[1] heures.
    duree: { format: "about {n} {unite}", unite: ["hour", "hours"], singulier: [1, 1], virgule: "." },
    lieuVol: { vol: "flight", bateau: "boat", format: "{lieu}, {mot} {v}" },
    deuxPoints: ": ",
    roles: { driver: ["driver", "drivers"], passenger: ["passenger", "passengers"] },
    // Le catalogue de l'agence est écrit dans sa langue principale : seul l'anglais peut en traduire des morceaux (horaires, durées, points
    // d'embarquement, frais de parc). Les autres langues impriment le texte du catalogue tel qu'il est (le repli est signalé avant l'envoi).
    traduitDuCatalogue: true,
    locale: "en-US",
  },
  fr: {
    mois: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    date: "{j}{sfx} {mois} {a}",
    dateOrdinale: "{j}{sfx} {mois} {a}",
    suffixes: { defaut: "", fin: {}, sauf: [], exact: { 1: "er" } },
    // « 8 h », « 14 h 30 ».
    heure: { format: "24h", pile: "{h} h", minutes: "{h} h {mm}" },
    personnes: { adulte: ["adulte", "adultes"], enfant: ["enfant", "enfants"], bebe: ["bébé", "bébés"], liaison: ", ", siege: "{liste} ({sieges})" },
    sieges: { enfant: ["siège enfant", "sièges enfant"], bebe: ["siège bébé", "sièges bébé"], liaison: ", ", aucun: "pas de siège enfant nécessaire" },
    bagages: { unite: ["bagage", "bagages"], avecPersonnes: "{n} {unite}", seul: "{n}", oui: "bagages", ouiSeul: "Oui", liaison: " + " },
    duree: { format: "environ {n} {unite}", unite: ["heure", "heures"], singulier: [0, 1.999], virgule: "," },
    lieuVol: { vol: "vol", bateau: "bateau", format: "{lieu}, {mot} {v}" },
    // Typographie française : une espace insécable avant les deux-points d'un libellé.
    deuxPoints: " : ",
    roles: { driver: ["conducteur", "conducteurs"], passenger: ["passager", "passagers"] },
    // Dans le message, un montant non rond s'écrit toujours avec deux décimales (« 1 034,50 »).
    decimalesFixes: true,
    traduitDuCatalogue: false,
    locale: "fr-FR",
    // Les exemples de l'aperçu des réglages (noms de lieux et de prestations fictifs) : jamais enregistrés.
    exemple: { billet: "Bateau rapide : Embarcadère principal → Île de la Tortue", transfert: "Minivan privé : Aéroport → Plage du Nord", location: "Scooter 125 cc", activite: "Cours de cuisine, visite du marché et déjeuner", bateau: "Tour des îles en bateau, journée complète", hotel: "Hôtel Exemple, Plage du Nord", vol: "AB 1234", embarquement: "Embarcadère principal", parc: "Droit d'entrée payé en espèces sur l'île", typeBateau: "Bateau rapide", de: "Embarcadère principal", vers: "Île de la Tortue", mode: "Bateau rapide", bagages3: "3 valises", bagages2: "2 valises" },
  },
};

export const LANGUES_CODES = Object.keys(MOTS);
export const motsDe = (langue) => MOTS[langue] || MOTS.en;
