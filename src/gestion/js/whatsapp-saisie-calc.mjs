// Champ de saisie de l'écran WhatsApp (WA-01 et WA-02, vague 2 du 29.11.2026) : la logique sans écran, testée par node --test
// (tests/gestion-whatsapp-saisie.test.js). Une seule zone d'écriture sous le fil : un message libre, ou la réponse préparée par l'IA quand
// il y en a une à faire (« Préparer une réponse » remplit ce champ, « Ignorer » le rend).
import { fenetre as fenetreDe, FENETRE_MS } from "./whatsapp-calc.mjs";
import { nouvelEnvoiId } from "./whatsapp-direct-calc.mjs";

// Moins de 3 heures avant la fin de la fenêtre de 24 h : le champ le dit (idée de l'audit produit).
export const ALERTE_FENETRE_MS = 3 * 3600 * 1000;

// État de la fenêtre de 24 h pour le champ : { ouverte, reste_ms, bientot, heures, minutes }. Sans message du client, fermée.
export function etatFenetre(messages = [], maintenant = Date.now()) {
  const f = fenetreDe(messages, maintenant);
  const reste = f.ouverte ? f.reste_ms : 0;
  return { ouverte: f.ouverte, reste_ms: reste, bientot: f.ouverte && reste < ALERTE_FENETRE_MS, heures: Math.floor(reste / 3600000), minutes: Math.floor((reste % 3600000) / 60000), depuis: f.depuis, jamais: !f.depuis };
}
// Le prochain changement visible de la fenêtre (entrée sous 3 h, minute suivante sous 3 h, fermeture), en ms : l'écran se met à jour là.
export function prochainChangementFenetre(messages = [], maintenant = Date.now()) {
  const f = etatFenetre(messages, maintenant);
  if (!f.ouverte) return null;
  if (!f.bientot) return f.reste_ms - ALERTE_FENETRE_MS + 50;
  return Math.min(f.reste_ms + 50, (f.reste_ms % 60000) + 50);
}
export { FENETRE_MS };

// Entrée : envoie sur un clavier physique (ordinateur), va à la ligne sur un écran tactile (le bouton envoie). Maj+Entrée va toujours à la
// ligne ; Cmd+Entrée ou Ctrl+Entrée envoie toujours (WA-09). Une saisie en cours de composition (accents, japonais) n'envoie jamais.
export function toucheEnvoie({ key, shiftKey = false, metaKey = false, ctrlKey = false, altKey = false, isComposing = false, keyCode = 0 } = {}, { tactile = false } = {}) {
  if (key !== "Enter" || isComposing || keyCode === 229 || altKey) return false;
  if (metaKey || ctrlKey) return true;
  if (shiftKey) return false;
  return !tactile;
}

// Hauteur du champ qui suit son texte : au moins une ligne, au plus `max` px (le reste défile dans le champ).
export const hauteurChamp = (scrollHeight, { min = 44, max = 200 } = {}) => Math.max(min, Math.min(max, Math.ceil(Number(scrollHeight) || 0)));

// ---- Brouillons -------------------------------------------------------------------------------------------------------------------------
// Un brouillon par conversation, gardé pour l'onglet (sessionStorage, comme l'Assistant) : changer de conversation, d'écran ou recharger la
// page ne le perd pas. Avec lui, l'identifiant d'envoi tiré au premier « Envoyer » : un renvoi du même texte (réponse perdue) garde le même,
// et la fonction ne fait partir qu'un message. Un texte modifié reçoit un nouvel identifiant.
const CLE = "gestion-wa-brouillon:";
// `proprietaire` : l'identifiant de la personne connectée. La clé le porte : une autre session dans le même onglet (déconnexion puis connexion,
// même après rechargement) ne lit jamais les brouillons de la précédente.
export function brouillonsLibres({ stockage = null, tirer = nouvelEnvoiId, proprietaire = () => "" } = {}) {
  const memoire = new Map();
  const cle = (id) => `${CLE}${proprietaire() || ""}:${id}`;
  const lireStock = (id) => {
    try {
      const brut = stockage && stockage.getItem(cle(id));
      const v = brut ? JSON.parse(brut) : null;
      return v && typeof v.texte === "string" ? { texte: v.texte, envoiId: typeof v.envoiId === "string" ? v.envoiId : null } : null;
    } catch {
      return null;
    }
  };
  const ecrire = (id, v) => {
    if (!v || !v.texte) {
      memoire.delete(cle(id));
      try {
        if (stockage) stockage.removeItem(cle(id));
      } catch {
        // stockage plein ou refusé : la mémoire suffit pour la visite
      }
      return;
    }
    memoire.set(cle(id), v);
    try {
      if (stockage) stockage.setItem(cle(id), JSON.stringify(v));
    } catch {
      // idem
    }
  };
  const lire = (id) => (id ? memoire.get(cle(id)) || lireStock(id) || { texte: "", envoiId: null } : { texte: "", envoiId: null });
  return {
    lire,
    texte: (id) => lire(id).texte,
    // Le texte change : l'identifiant tiré pour l'ancien texte ne vaut plus.
    garder(id, texte) {
      const avant = lire(id);
      ecrire(id, { texte: String(texte || ""), envoiId: avant.texte === texte ? avant.envoiId : null });
    },
    // L'identifiant d'envoi de ce texte : le même tant que le texte ne change pas.
    envoiPour(id, texte) {
      const avant = lire(id);
      if (avant.texte === texte && avant.envoiId) return avant.envoiId;
      const envoiId = tirer();
      ecrire(id, { texte, envoiId });
      return envoiId;
    },
    // Remis dans le champ après un refus sûr ou « Pas parti » : le même texte garde le même identifiant (le message retiré l'a libéré).
    remettre(id, texte, envoiId) {
      if (lire(id).texte) return false;
      ecrire(id, { texte, envoiId: envoiId || null });
      return true;
    },
    // R371-13 : l'identifiant venu du brouillon partagé (autre onglet, autre appareil) pour le même texte est repris ici. Deux onglets qui
    // envoient le même brouillon envoient alors le même identifiant : un seul message part (« deja_recu » pour le second).
    adopter(id, texte, envoiId) {
      if (!envoiId || typeof envoiId !== "string") return false;
      const avant = lire(id);
      if (avant.texte !== texte || avant.envoiId === envoiId) return false;
      ecrire(id, { texte, envoiId });
      return true;
    },
    vider: (id) => ecrire(id, null),
  };
}

// ---- Réponse préparée dans le champ -----------------------------------------------------------------------------------------------------
// Ce que le champ montre : la réponse préparée à faire (badge, avertissements, texte) ou le brouillon libre. Une réponse préparée arrivée
// pendant que la personne écrit autre chose ne lui retire pas son texte : le champ garde le brouillon et propose la réponse (« prete »).
export function modeSaisie({ proposition = null, brouillonLibre = "", choisie = null } = {}) {
  const aFaire = !!proposition && proposition.statut === "a_faire" && typeof proposition.texte === "string";
  if (!aFaire) return { mode: "libre", prete: false };
  if (choisie === proposition.id) return { mode: "preparee", prete: false };
  if (String(brouillonLibre || "").trim()) return { mode: "libre", prete: true };
  return { mode: "preparee", prete: false };
}

// « Ignorer » demande confirmation seulement si la réponse a été retouchée (WA-02).
export const ignorerDemandeConfirmation = (texteAffiche, texteProposition) => String(texteAffiche || "").trim() !== String(texteProposition || "").trim();

// Durée pendant laquelle « Annuler » reste proposé après « Ignorer ».
export const ANNULER_IGNORER_MS = 6000;
