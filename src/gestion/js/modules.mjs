// Modules de Gestion (SaaS, 17.11.2026) : chaque écran propre à un métier est un module, plus un test de mode écrit dans l'écran.
// Un module dit pour quelles façons de travailler il existe (pour), ce qu'il demande (requiert, site) et s'il s'allume seul.
// Règle de Jérémy (12.11.2026) : chaque entreprise n'a que ses écrans. Le réglage « Écrans » éteint ou rallume un module là où il existe,
// il ne l'ouvre jamais ailleurs (un écran de partenaires n'a pas de sens dans une entreprise de devis sur mesure).
// Le déroulé propre à une façon de travailler (facture directe, Booking confirmation, paiement au chauffeur) reste réglé par reglages.fonctionnement.
// Options payantes (lot L8, migration 162) : un module qui porte `option` n'existe que si l'organisation a pris cette option
// (organisations.options, écrite par l'éditeur seul). Ni « Écrans » ni un réglage de l'entreprise ne le rouvrent.
// Logique pure, testée par tests/gestion-modules.test.js et tests/gestion-options-payantes.test.js.

import { N_ } from "./i18n.mjs";

export const FONCTIONNEMENTS = ["sur_mesure", "excursions", "taxi"];
export const fonctionnementDe = (r) => (r && FONCTIONNEMENTS.includes(r.fonctionnement) ? r.fonctionnement : "sur_mesure");

// ecrans : clés des écrans (routes et entrées du menu) que le module ouvre. Un module sans écran ajoute un bouton, une section ou un onglet de la
// Comptabilité (banque, fiduciaire, dû : comptabilite-acces.mjs).
// parDefaut : false pour un module que chaque entreprise allume elle-même (éteint pour une organisation nouvelle ou existante).
// reglable : false pour un module qui a déjà son propre réglage (la fiduciaire s'allume dans ses réglages).
// option : l'option payante sans laquelle le module n'existe pas, dans aucune façon de travailler.
export const MODULES = [
  { id: "catalogue", nom: N_("Catalogue de formules"), aide: N_("Les formules et leurs prix, à ajouter aux devis."), ecrans: ["catalogue"], pour: ["sur_mesure"] },
  { id: "partenaires", nom: N_("Partenaires et tarifs"), aide: N_("Les prestataires, leurs prix de vente et leurs nets."), ecrans: ["partenaires", "tarifs"], pour: ["excursions", "taxi"] },
  { id: "trajets", nom: N_("Trajets et règles"), aide: N_("Horaires des bateaux et conditions des partenaires (parc, enfants, annulation)."), ecrans: ["trajets", "regles"], pour: ["excursions"], requiert: "partenaires" },
  { id: "du", nom: N_("Dû aux partenaires"), aide: N_("Ce qui reste à payer à chaque partenaire."), ecrans: [], pour: ["excursions"], requiert: "partenaires" },
  { id: "reservations", nom: N_("Réservations et agenda du jour"), aide: N_("Une réservation par service, avec son voucher, et l'agenda sur l'accueil."), ecrans: ["reservations"], pour: ["excursions", "taxi"] },
  { id: "messages", nom: N_("Messages types"), aide: N_("Les messages à copier pour le client et le partenaire."), ecrans: ["messages"], pour: ["excursions", "taxi"] },
  { id: "commissions", nom: N_("Commissions de la veille"), aide: N_("Sur l'accueil, les courses d'hier dont la commission est à demander."), ecrans: [], pour: ["taxi"], requiert: "reservations" },
  { id: "demandes_site", nom: N_("Demandes du site"), aide: N_("Les demandes envoyées par le formulaire du site."), ecrans: ["demandes"], pour: ["excursions", "taxi"], site: true },
  { id: "bandeau_site", nom: N_("Bandeau du site"), aide: N_("Le message affiché en haut des pages du site."), ecrans: ["bandeau"], pour: ["excursions", "taxi"], site: true },
  { id: "fiduciaire", nom: N_("Factures pour la fiduciaire"), aide: "", ecrans: [], pour: ["excursions", "taxi"], reglable: false },
  // Salaires (01.12.2026, migrations 211 et 212) : éteint tant qu'une entreprise ne l'allume pas dans « Écrans » (parDefaut).
  { id: "salaires", nom: N_("Salaires"), aide: N_("La liste des salariés et leurs fiches de salaire en PDF. Les droits sur les salaires s'appliquent en plus."), ecrans: ["salaires"], pour: FONCTIONNEMENTS, parDefaut: false },
  // Options payantes : réglées par l'éditeur (Administration), allumées ensuite par l'entreprise dans ses propres réglages (Assistant IA,
  // Réglages WhatsApp). « Suivi de l'assistant » (#/assistant) et « Mémoire de l'assistant » (#/memoire, migration 186) ont la clé de
  // route « reglages » : app.mjs les rattache par leur adresse.
  { id: "whatsapp", nom: N_("WhatsApp"), aide: N_("La boîte WhatsApp partagée : messages des clients, réponses, vouchers envoyés."), ecrans: ["whatsapp"], pour: FONCTIONNEMENTS, option: "whatsapp", reglable: false },
  { id: "assistant", nom: N_("Assistant IA"), aide: N_("L'onglet Assistant, l'import de brochures et les réponses WhatsApp préparées."), ecrans: ["agent", "temps-trajets"], adresses: ["#/assistant", "#/memoire"], pour: FONCTIONNEMENTS, option: "assistant", reglable: false },
  // Banque (migrations 200 à 206, 01.12.2026) : relevés, rapprochement proposé par l'IA, registre de dépenses. Option payante.
  { id: "banque", nom: N_("Banque"), aide: N_("Le relevé du mois importé et contrôlé, chaque mouvement rapproché avec l'aide de l'IA, le registre des dépenses."), ecrans: [], pour: FONCTIONNEMENTS, option: "banque", reglable: false },
  { id: "ameliorations", nom: N_("Demandes d'amélioration"), aide: N_("Demander un changement de l'outil depuis l'Assistant."), ecrans: [], pour: FONCTIONNEMENTS, option: "ameliorations", requiert: "assistant", reglable: false },
];
export const OPTIONS = MODULES.filter((m) => m.option).map((m) => m.option);

const PAR_ID = new Map(MODULES.map((m) => [m.id, m]));
export const moduleDe = (id) => PAR_ID.get(id) || null;
// Module qui ouvre un écran donné (null : écran commun à toutes les entreprises).
export const moduleDeLEcran = (cle) => MODULES.find((m) => m.ecrans.includes(cle)) || null;
// Module d'une adresse dont la clé de route est partagée (#/assistant a la clé « reglages ») : null sinon.
export const moduleDeLAdresse = (hash) => MODULES.find((m) => (m.adresses || []).some((a) => String(hash || "").split("?")[0] === a)) || null;
// Module qui porte une option payante (null pour une clé inconnue).
export const moduleDeLOption = (option) => MODULES.find((m) => m.option === option) || null;
// L'option est-elle prise ? `options` : organisations.options. Une liste absente (organisation pas encore lue) ferme.
export const optionPrise = (option, options) => Array.isArray(options) && options.includes(option);

// Le module existe-t-il pour cette entreprise (façon de travailler, module requis, site) ? Le réglage « Écrans » n'y change rien.
// publieSite : entites.publie_site. Une valeur absente (données d'avant la migration 42, démo) ne ferme rien.
// options : organisations.options. Seuls les modules qui portent `option` la lisent ; pour eux, une liste absente ferme.
export function moduleDisponible(id, { reglages, publieSite, options } = {}) {
  const m = moduleDe(id);
  // Un id inconnu (faute de frappe à l'appel) ferme : un écran ne s'ouvre jamais par erreur dans une entreprise qui ne l'a pas.
  if (!m) return false;
  if (!m.pour.includes(fonctionnementDe(reglages))) return false;
  if (m.site && publieSite === false) return false;
  if (m.option && !optionPrise(m.option, options)) return false;
  if (m.requiert && !moduleAllume(m.requiert, { reglages, publieSite, options })) return false;
  return true;
}

// Disponible, et pas éteint dans « Écrans ». Sans choix (null ou absent), un module disponible est allumé (voir parDefaut).
export function moduleAllume(id, contexte = {}) {
  if (!moduleDisponible(id, contexte)) return false;
  return choixModule(id, contexte.reglages);
}

// Le choix de l'entreprise dans « Écrans » : sans choix, un module est allumé, sauf celui qui porte parDefaut: false.
export function choixModule(id, reglages) {
  const v = ((reglages && reglages.modules) || {})[id];
  return (moduleDe(id) || {}).parDefaut === false ? v === true : v !== false;
}

// Modules proposés dans Réglages, Écrans, pour cette entreprise.
export const modulesReglables = (contexte = {}) => MODULES.filter((m) => m.reglable !== false && moduleDisponible(m.id, { ...contexte, reglages: { ...(contexte.reglages || {}), modules: {} } }));
