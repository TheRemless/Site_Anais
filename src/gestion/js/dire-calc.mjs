// La feuille « Dire » (refonte de la coque, 06.12.2026) : ce qui se décide sans écran, testé par node --test (tests/gestion-dire.test.js).
// L'écran est dans dire.mjs, chargé à la demande ; la barre du bas est dessinée par app.mjs.
import { N_ } from "./i18n.mjs";

// ---- Suggestions qui répondent sans modèle --------------------------------------------------------------------------------------------------
// Chacune ouvre un écran déjà instantané (exploration du 06.12.2026 : « qui part demain » ne doit pas attendre un modèle). Une suggestion dont
// l'écran est fermé à la personne n'apparaît pas.
export function suggestionsDire({ pointDuSoir = false, encaisser = false } = {}) {
  return [
    pointDuSoir ? { cle: "demain", libelle: N_("Qui part demain ?"), href: "#/soir" } : null,
    encaisser ? { cle: "payer", libelle: N_("Qui doit encore payer ?"), href: "#/encaisser" } : null,
    { cle: "aujourdhui", libelle: N_("Les départs d'aujourd'hui"), href: "#/" },
  ].filter(Boolean);
}

// ---- L'envoi à l'Assistant -------------------------------------------------------------------------------------------------------------------
// Le corps envoyé à la fonction « agent », comme l'écran Assistant le fait pour une nouvelle conversation (views/agent.mjs, envoyer) : une
// conversation neuve, reliée au dossier quand la feuille a été ouverte depuis lui. Rien d'autre : le moteur de l'Assistant reste le sien.
export function corpsDire({ entiteId, texte, dossierId = null, langue = "fr", envoiId, capacites = [] }) {
  const corps = { entite_id: entiteId, conversation_id: null, texte: String(texte || "").trim(), envoi_id: envoiId };
  if (dossierId) corps.dossier_id = dossierId;
  if (langue === "en") corps.langue = "en";
  if (capacites.length) corps.capacites = [...capacites];
  return corps;
}

// Au-delà de 8 000 caractères, la fonction refuse le message (message_invalide) : la feuille le dit avant d'envoyer.
export const TEXTE_MAX = 8000;
export function refusTexte(texte) {
  const t = String(texte || "").trim();
  if (!t) return "vide";
  if (t.length > TEXTE_MAX) return "trop_long";
  return null;
}

// Jusqu'à 20 s, l'attente est normale ; au-delà, la feuille le dit et propose de la quitter (la réponse arrive dans l'Assistant).
export const ATTENTE_LONGUE_MS = 20_000;
export const phaseAttente = (ecoule) => (ecoule >= ATTENTE_LONGUE_MS ? "longue" : "normale");

// Ce que la feuille montre d'un envoi (agent-envois.mjs) : où il en est, et ce qu'elle doit faire à la fin. Une réponse qui porte une carte, une
// frise, des vouchers ou un souvenir s'ouvre dans la conversation (les cartes se valident là, avec leurs gestes) ; un texte seul reste dans la
// feuille, avec le lien vers la conversation.
const ITEMS = ["carte", "planning", "vouchers", "souvenir"];
export function lireEnvoi(envoi) {
  if (!envoi) return { etat: "aucun" };
  const evenements = envoi.evenements || [];
  const items = evenements.filter((ev) => ev && ITEMS.includes(ev.t)).length;
  // Les tours séparés par un outil (« etape ») forment des paragraphes distincts : jamais deux phrases collées.
  const blocs = [""];
  for (const ev of evenements) {
    if (!ev) continue;
    if (ev.t === "texte") blocs[blocs.length - 1] += ev.delta || "";
    else if (ev.t === "etape" && blocs[blocs.length - 1].trim()) blocs.push("");
  }
  const texte = blocs.map((b) => b.trim()).filter(Boolean).join("\n\n");
  // Une erreur dite pendant le flux (crédit épuisé au deuxième tour, par exemple) : la fonction finit quand même « ok ».
  const flux = evenements.find((ev) => ev && ev.t === "erreur" && ev.erreur);
  const base = { conversationId: envoi.conversationId || null, etape: envoi.etape || "", texte, items };
  if (!envoi.fini) return { ...base, etat: "attente" };
  const r = envoi.resultat || {};
  if (r.erreur && r.erreur !== "deja_recu") return { ...base, etat: "erreur", erreur: r.erreur, detail: r };
  if (flux && !items && !texte.trim()) return { ...base, etat: "erreur", erreur: flux.erreur, detail: flux };
  // Déjà reçu (un renvoi) : la conversation existe, la réponse y est.
  const conversationId = base.conversationId || r.conversation_id || null;
  const ailleurs = items > 0 || !!flux || r.erreur === "deja_recu" || !texte.trim();
  return { ...base, conversationId, etat: "fini", ouvrir: ailleurs && conversationId ? "conversation" : "feuille" };
}

// Les erreurs qui gardent le texte à renvoyer tel quel : rien n'est arrivé au serveur, ou il n'a rien gardé.
export const RENVOYABLES = ["hors_ligne", "occupe", "indisponible", "base", "non_connecte", "coupure", "conversation_occupee"];
// Les erreurs qui ferment l'Assistant pour un moment : la feuille garde ses raccourcis, le champ dit pourquoi il ne part pas.
export const SANS_ASSISTANT = ["credit_epuise", "plafond_du_mois", "quota_atteint", "limite_du_jour", "agent_eteint", "droit_manquant", "non_configure"];

// L'aide de la dictée (« Touchez le micro du clavier pour dicter ») : une seule fois par appareil, au téléphone.
export const CLE_AIDE_DICTEE = "gestion-dire-aide-vue";
export const montrerAideDictee = ({ telephone, dejaVue }) => !!telephone && !dejaVue;
