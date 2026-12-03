// Effacer une personne, durées de conservation, départ d'une agence (migrations 248 et 249) : les mots de l'écran et ce qui se calcule sans base.
// Logique pure, testée par tests/gestion-effacement.test.js.
import { N_ } from "./i18n.mjs";

// Les tables rangées par ce que la personne reconnaît. Une table absente d'ici (une migration future) se dit « Autres données ».
const FAMILLES = [
  [N_("Fiches clients"), ["clients"]],
  [N_("Dossiers, devis et services"), ["dossiers", "documents", "reservations", "reservations_nets", "paiements"]],
  [N_("Conversations WhatsApp et messages"), ["whatsapp_conversations", "whatsapp_messages", "whatsapp_notes", "whatsapp_propositions", "whatsapp_brouillons", "whatsapp_evenements", "whatsapp_evenements_ignores"]],
  [N_("Assistant : conversations et mémoire"), ["agent_conversations", "agent_messages", "agent_cartes", "agent_fichiers", "agent_memoire", "agent_memoire_journal", "agent_apprentissages", "agent_brouillons", "ameliorations"]],
  [N_("Demandes du site"), ["demandes_site"]],
  [N_("Tâches et notifications"), ["taches", "notifications", "notifications_evenements", "partenaires_notifs_courses"]],
  [N_("Pièces jointes"), ["pieces_jointes"]],
  [N_("Corbeille et anciennes versions"), ["corbeille", "documents_historique"]],
  [N_("Journal d'activité"), ["journal"]],
  [N_("Banque : noms appris"), ["banque_contreparties", "banque_questions", "banque_rapprochements"]],
  [N_("Imports"), ["imports", "imports_lignes"]],
  [N_("Lieux calculés par l'outil"), ["hotels_lieux", "lieux_geo", "temps_trajets", "trajets_ors"]],
  [N_("Bandeau du site"), ["bandeaux_site"]],
];
const AUTRES = N_("Autres données");
// { table: n } → [{ famille, n }], dans l'ordre de l'écran, sans les zéros.
export function parFamille(comptes) {
  const reste = { ...(comptes || {}) };
  const lignes = [];
  for (const [famille, tables] of FAMILLES) {
    let n = 0;
    for (const t of tables) { n += Number(reste[t]) || 0; delete reste[t]; }
    if (n) lignes.push({ famille, n });
  }
  const n = Object.values(reste).reduce((s, x) => s + (Number(x) || 0), 0);
  if (n) lignes.push({ famille: AUTRES, n });
  return lignes;
}

// Ce qui reste, et pourquoi. `quoi` et `raison` viennent de la base.
const GARDES = { dossiers: N_("Dossiers payés ou facturés, sans leurs notes"), documents: N_("Factures et devis payés, tels qu'ils ont été émis : nom, adresse, voyageurs, services"), documents_historique: N_("Anciennes versions des factures, telles qu'elles ont été émises"), corbeille: N_("Dossiers supprimés qui touchent à l'argent, sans leurs notes"), documents_autres: N_("Factures d'autres clients où son nom figure"), paiements: N_("Paiements, sans leur note"), banque_mouvements: N_("Lignes du relevé bancaire"), banque_depenses: N_("Registre des dépenses"), fiduciaire_factures: N_("Factures pour la fiduciaire (initiales seulement)"), fiduciaire_releves: N_("Relevés des partenaires (initiales seulement)"), partenaires: N_("Fiche partenaire"), profils: N_("Compte de l'équipe"), pieces_jointes: N_("Fichiers à son nom dans d'autres dossiers"), agent_fichiers: N_("Fichiers joints à une conversation de l'assistant qui la cite") };
const RAISONS = { comptabilite: N_("à garder pour la comptabilité"), facture: N_("une facture émise ne se réécrit pas"), banque: N_("pièce comptable"), releve: N_("pièce comptable"), partenaire: N_("se supprime dans Partenaires"), equipe: N_("se gère dans Utilisateurs"), reglage: N_("à corriger dans les réglages"), fichier: N_("à supprimer ou à renommer dans le dossier"), fil_cite: N_("peut-être ceux d'un autre client, à vérifier") };
// Ce qui reste ouvert, dans les deux sens (dossiers_argent_ouvert, migration 248).
export const ARGENT = { solde: N_("reste à payer par le client"), rembourser: N_("à rendre au client"), commission: N_("commission à recevoir du partenaire"), net: N_("à payer au partenaire") };
export const texteGarde = (g) => ({ quoi: GARDES[g.quoi] || AUTRES, raison: RAISONS[g.raison] || "", n: Number(g.n) || 0 });

// Les refus de la base, en clair. Chaque phrase dit quoi faire.
export const REFUS = {
  en_cours: N_("Cette personne a un voyage en cours ou à venir. Attendez la fin du voyage, ou annulez le dossier."),
  argent: N_("De l'argent est encore ouvert avec cette personne. Réglez-le d'abord si vous le pouvez."),
  partenaire: N_("Ce numéro est celui d'un partenaire. Corrigez le numéro sur l'une des deux fiches, ou supprimez le partenaire dans Partenaires."),
  numero_partage: N_("Ce numéro sert aussi à un client que vous gardez : la conversation reste à ce client."),
  introuvable: N_("Cette personne n'est plus dans l'agence : elle a peut-être déjà été effacée."),
  perime: N_("Quelque chose a changé depuis l'aperçu, par exemple un message reçu. Rien n'a été effacé. Relisez le nouvel aperçu."),
  saisie: N_("Donnez le prénom et le nom, ou un numéro de téléphone complet, ou une adresse e-mail. Un nom de famille seul toucherait d'autres personnes."),
  aucune_trace: N_("Aucune trace de cette personne dans l'agence. Vérifiez l'orthographe, ou essayez avec son téléphone ou son e-mail."),
  editrice: N_("L'organisation qui édite le logiciel ne s'efface pas."),
  derniere: N_("La dernière organisation ne s'efface pas."),
  sans_demande: N_("Cette agence n'a pas demandé sa fermeture."),
  delai: N_("Le délai de rétractation n'est pas terminé."),
  sans_export: N_("L'agence n'a pas téléchargé l'export complet depuis sa demande."),
  export_perime: N_("L'agence a travaillé depuis le début de son dernier export. Elle doit exporter de nouveau, ou y renoncer par écrit."),
  nom: N_("Le nom tapé n'est pas celui de l'agence."),
};
export const RAISONS_FICHE = { telephone: N_("même téléphone"), ancien_telephone: N_("téléphone que sa fiche a porté un jour"), email: N_("même e-mail"), nom: N_("même nom"), conversation: N_("reliée à la conversation WhatsApp"), reliee: N_("reliée à sa fiche par son numéro") };

// Durées de conservation : le nom de chaque famille et ce que « trop vieux » veut dire pour elle.
export const CONSERVATION = {
  journal: [N_("Journal d'activité"), N_("Qui a créé, modifié ou supprimé quoi. Les changements de paiements et de factures restent.")],
  demandes_site: [N_("Demandes du site sans suite"), N_("Celles qui ne sont pas devenues un dossier.")],
  documents_historique: [N_("Anciennes versions des documents"), N_("Les devis d'avant une correction. Les factures et leurs versions restent.")],
  whatsapp_evenements: [N_("Événements WhatsApp bruts"), N_("Ce que le fournisseur envoie. Les messages restent. Déjà supprimés à 30 jours.")],
  whatsapp_medias: [N_("Photos et fichiers WhatsApp"), N_("Le message reste, le fichier part. Déjà supprimés à 90 jours.")],
  corbeille: [N_("Corbeille des dossiers"), N_("Passé ce délai, un dossier supprimé ne se restaure plus. Un dossier payé ou facturé y reste.")],
  notifications: [N_("Notifications"), N_("Celles du centre de notifications. Déjà supprimées à 90 jours.")],
  fichiers_oublies: [N_("Fichiers des dossiers supprimés"), N_("Supprimer un dossier laisse ses pièces jointes au stockage, sans écran pour les voir. Passé ce délai, elles partent.")],
};
// Les saisies du formulaire → { durees } à envoyer (seulement ce qui change), ou { erreur: famille }.
export function dureesSaisies(familles, saisies) {
  const durees = {};
  for (const f of familles) {
    const t = String(saisies[f.famille] ?? "").trim();
    if (t === "") { if (f.propre) durees[f.famille] = null; continue; }
    const n = Number(t);
    if (!Number.isInteger(n) || n < f.mini || n > f.maxi) return { erreur: f.famille };
    if (n !== f.jours) durees[f.famille] = n;
  }
  return { durees };
}
// Ce qu'on tape pour une personne sans fiche : le prénom avec le nom, un numéro entier ou une adresse. null : pas assez pour ne viser qu'elle (même règle que la base).
export function personneSaisie({ prenom = "", nom = "", telephone = "", email = "" }) {
  const s = Object.fromEntries(Object.entries({ prenom, nom, telephone, email }).map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v));
  const entier = (s.prenom || "").length >= 2 && (s.nom || "").length >= 2;
  if (!entier && (s.prenom || s.nom)) return null;
  return entier || (s.telephone || "").replace(/\D/g, "").length >= 7 || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email || "") ? s : null;
}
export const aPurger = (familles) => familles.reduce((s, f) => s + (Number(f.a_purger) || 0), 0);

// Une fiche réduite par un effacement n'a plus rien à effacer : l'entrée disparaît de sa fiche.
export const dejaEffacee = (c) => !!c && !c.telephone && !c.email && !c.prenom && new RegExp(`^(Personne effacée|Erased person) ${String(c.id).slice(0, 8)}$`).test(c.nom || "");
