// Réponses enregistrées dans le champ de saisie WhatsApp (lot C, point 1, vague 2 du 29.11.2026) : « / » au début d'un mot ouvre la liste
// des messages types de l'entreprise de la conversation (écran « Messages types », D9), dans la langue du client d'abord. Logique sans
// écran, testée par node --test (tests/gestion-whatsapp-reponses.test.js). Seulement des messages au client, actifs, non vides.
import { normaliser } from "./whatsapp-recherche-calc.mjs";

// « / » tapé en début de champ ou après une espace, suivi de 0 à 30 caractères sans espace, juste avant le curseur.
export function declencheur(texte = "", curseur = String(texte).length) {
  const avant = String(texte).slice(0, curseur);
  const m = avant.match(/(^|\s)\/([^\s/]{0,30})$/);
  if (!m) return null;
  return { debut: curseur - m[2].length - 1, fin: curseur, requete: m[2] };
}

const destinataire = (m) => (m && m.pour) || (m && /partenaire|relance|modification|annulation|partner/i.test(m.cle || "") ? "partenaire" : "client");
// Les réponses proposées : messages types au client, actifs, de la langue demandée (toutes si aucune dans cette langue), filtrés par la
// requête (titre, usage, texte ; sans casse ni accents), titre trié. `max` au plus.
export function reponsesProposees(messages = [], { langue = "", requete = "", max = 8 } = {}) {
  const tous = (messages || []).filter((m) => m && m.corps && m.actif !== false && destinataire(m) === "client");
  const q = normaliser(requete).trim();
  const correspond = (m) => !q || normaliser(`${m.titre || ""} ${m.cle || ""} ${m.corps}`).includes(q);
  const deLangue = tous.filter((m) => !langue || m.langue === langue);
  const base = deLangue.length ? deLangue : tous;
  return base
    .filter(correspond)
    .sort((a, b) => String(a.titre || "").localeCompare(String(b.titre || ""), "fr"))
    .slice(0, max);
}
// Les langues qui ont au moins une réponse (pour les puces de la liste).
export const languesDisponibles = (messages = []) => [...new Set((messages || []).filter((m) => m && m.corps && m.actif !== false && destinataire(m) === "client").map((m) => m.langue).filter(Boolean))];

// Le texte avec la réponse à la place de « /requête », et la position du curseur après elle.
export function inserer(texte, { debut, fin }, corps) {
  const t = String(texte || "");
  const avant = t.slice(0, debut);
  const apres = t.slice(fin);
  const milieu = String(corps || "");
  return { texte: `${avant}${milieu}${apres}`, curseur: avant.length + milieu.length };
}
// Les variables d'un message type encore à remplir ({date}, {heure}…) : le message ne part pas tant qu'il en reste.
export const variablesRestantes = (texte = "") => [...new Set([...String(texte).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
