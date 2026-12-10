// Les codes du journal d'usage (refonte, lot Signaler, 06.12.2026). Le journal ne garde que des codes de cette liste : jamais le texte d'un bouton,
// d'un champ ou d'un message, jamais un nom, un numéro ni un montant. La base refuse tout code absent de sa copie (table usage_codes, migration 276) ;
// tests/gestion-retours-codes.test.js échoue si les deux listes divergent. Un code ajouté ici s'ajoute donc aussi dans une migration.
// Sans dépendance : importé par le journal (navigateur), les tests et le contrôle SQL.

// Les écrans (clés de ROUTES dans app.mjs, plus quelques-uns sans route propre). « autre » : un écran que la liste ne connaît pas.
export const ECRANS = [
  "tableau", "reservations", "reservation", "temps-trajets", "agent", "messages", "comptabilite", "salaires", "demandes", "whatsapp", "bandeau", "a-verifier",
  "partenaires", "tarifs", "trajets", "regles", "dossiers", "dossier", "nouveau", "clients", "catalogue", "reglages", "assistant", "memoire", "admin", "journal",
  "analyses", "groupe", "taches", "soir", "import", "champs", "retours", "dire", "autre",
];

// Les gestes : des familles de boutons, pas des boutons. Un geste n'est jamais nommé d'après son texte.
export const GESTES = [
  "bouton", "lien", "onglet", "choix", "champ", "envoyer", "fermer", "menu", "dire", "defaire", "ouvrir", "enregistrer", "annuler", "recherche",
  "as-envoyer", "as-valider", "as-verifier", "as-ecarter",
];

// Les tâches mesurées (début, fin, abandon).
export const TACHES = ["nouveau", "chercher", "encaisser", "voucher", "devis", "confirmation", "commission", "soir", "assistant"];

// Les genres de ligne du journal : un écran ouvert, un geste, un refus de saisie, une saisie abandonnée, une tâche terminée, une recherche sans résultat,
// un aller-retour rapide entre deux écrans.
export const GENRES = ["ecran", "geste", "refus", "abandon", "fini", "vide", "allerretour"];

// Ce que devient une proposition de l'Assistant (vue par ce qu'elle fait ensuite) : validée telle quelle, corrigée puis validée, redemandée autrement,
// refaite à la main (déduit : même tâche dans les 3 minutes), écartée ou laissée.
export const ISSUES_ASSISTANT = ["telle", "corrigee", "redemande", "main", "abandon"];

export const ISSUES_TACHE = ["fini", "abandon"];
export const APPAREILS = ["tel", "bureau"];

// Bornes que la base répète (contrôles de colonnes) : un paquet plus gros ou une valeur hors bornes est refusé en entier.
export const BORNES = {
  evenementsParPaquet: 200,
  tachesParPaquet: 50,
  propositionsParPaquet: 50,
  secondesTacheMax: 7200,
  touchersMax: 500,
  refusMax: 50,
  conservationJours: 90,
  // Un événement date de l'appareil : la base l'accepte de 2 jours en arrière à 5 minutes en avant (file locale hors connexion).
  retardMaxJours: 2,
  avanceMaxMinutes: 5,
};

export const codeConnu = (genre, code) => (genre === "ecran" ? ECRANS : genre === "geste" ? GESTES : genre === "tache" ? TACHES : []).includes(code);
