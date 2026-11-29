// Brouillons WhatsApp partagés entre les appareils d'une personne (migration 136, complément du 29.11.2026) : la logique sans écran,
// testée par node --test (tests/gestion-whatsapp-brouillons.test.js). Même règle que l'Assistant (agent_brouillons).
// Local d'abord : le champ affiche tout de suite ce qui est dans l'onglet (whatsapp-saisie-calc.mjs, brouillonsLibres et la Map des réponses
// préparées), la base en garde une copie pour les autres appareils. Enregistrement environ 800 ms après la dernière frappe, tout de suite quand
// la page se cache, se ferme ou qu'on change de conversation. Jamais de remplacement sous les doigts : focus dans le champ ou frappe depuis
// moins de 5 s, le texte local gagne.

export const DELAI_BROUILLON_MS = 800;
export const FRAPPE_RECENTE_MS = 5000;

// Une clé par personne et conversation : le message libre, ou la réponse préparée retouchée (proposition).
export const cleBrouillon = (conversationId, propositionId = null) => `${conversationId}:${propositionId || "libre"}`;
export function lireCle(cle) {
  const [conversation_id, p] = String(cle || "").split(":");
  return { conversation_id, proposition_id: p && p !== "libre" ? p : null };
}

// Une version arrive du serveur (chargement, temps réel, retour en ligne) : que faire du champ de cet appareil ?
//   local   { texte, base, sale } : texte affiché, maj_le de la dernière version du serveur connue ici, modification pas encore enregistrée.
//   serveur { texte, maj_le } ou null (aucune ligne : jamais écrit, envoyé ou effacé ailleurs).
// Rend « garder » (rien ne change ici), « prendre » (le texte du serveur remplace celui du champ ; null vide) ou « pousser » (le texte local
// part vers la base).
export function reconcilier({ local = null, serveur = null, focus = false, derniereFrappe = 0, maintenant = Date.now() } = {}) {
  const l = { texte: (local && local.texte) || "", base: (local && local.base) || null, sale: !!(local && local.sale) };
  const sousLesDoigts = focus || (derniereFrappe && maintenant - derniereFrappe < FRAPPE_RECENTE_MS);
  const memeTexte = (serveur ? serveur.texte : "") === l.texte;
  if (memeTexte) return { action: "garder", base: serveur ? serveur.maj_le : null, propre: true };
  // Frappe en cours ou modification locale pas encore partie (hors connexion, enregistrement en attente) : le local gagne et part.
  if (sousLesDoigts || l.sale) return { action: l.sale ? "pousser" : "garder" };
  if (!serveur) {
    // Plus de ligne alors que cet appareil en connaissait une : envoyé ou effacé ailleurs, le champ se vide. Jamais vu en base : un
    // brouillon local d'avant la migration (ou hors connexion) part vers la base.
    return l.base ? { action: "prendre", texte: "", base: null } : l.texte ? { action: "pousser" } : { action: "garder" };
  }
  // Une version plus récente que celle d'où part le champ : écrite sur un autre appareil.
  if (!l.base || Date.parse(serveur.maj_le) > Date.parse(l.base)) return { action: "prendre", texte: serveur.texte, base: serveur.maj_le };
  return { action: "pousser" };
}

// Enregistrement différé, une écriture à la fois par clé (la dernière valeur gagne). `ecrire(cle, valeur)` rend une promesse { maj_le } ;
// un échec (hors connexion) garde la valeur en attente jusqu'au prochain `toutDeSuite` (retour en ligne, page cachée, nouvelle frappe).
export function enregistreurBrouillons({ ecrire, delai = DELAI_BROUILLON_MS, minuterie = { poser: (f, ms) => setTimeout(f, ms), retirer: (t) => clearTimeout(t) }, surEcrit = () => {}, surEchec = () => {} } = {}) {
  const attente = new Map(); // cle → valeur à écrire
  const minuteurs = new Map();
  const enCours = new Map(); // cle → promesse
  const lancer = (cle) => {
    minuterie.retirer(minuteurs.get(cle));
    minuteurs.delete(cle);
    if (!attente.has(cle)) return enCours.get(cle) || Promise.resolve();
    // Une écriture déjà en route pour cette clé : la suivante part après elle (l'ordre des versions est gardé).
    if (enCours.has(cle)) return enCours.get(cle).then(() => lancer(cle));
    const valeur = attente.get(cle);
    attente.delete(cle);
    const p = Promise.resolve()
      .then(() => ecrire(cle, valeur))
      .then(
        (r) => surEcrit(cle, valeur, r || {}),
        (err) => {
          // Rien de plus récent n'attend : la valeur échouée reste à écrire.
          if (!attente.has(cle)) attente.set(cle, valeur);
          surEchec(cle, valeur, err);
        }
      )
      .finally(() => enCours.delete(cle));
    enCours.set(cle, p);
    return p;
  };
  return {
    noter(cle, valeur) {
      attente.set(cle, valeur);
      minuterie.retirer(minuteurs.get(cle));
      minuteurs.set(cle, minuterie.poser(() => void lancer(cle), delai));
    },
    // Tout de suite : une clé, les clés d'une conversation (préfixe « conv: ») ou toutes.
    toutDeSuite(filtre = null) {
      const cles = [...new Set([...attente.keys(), ...enCours.keys()])].filter((c) => !filtre || c === filtre || c.startsWith(filtre));
      return Promise.all(cles.map(lancer));
    },
    // Oublie ce qui attend (envoi parti : la base a vidé le brouillon dans sa transaction) et rend l'écriture encore en route, à attendre.
    annuler(filtre) {
      for (const c of [...attente.keys()]) if (c === filtre || c.startsWith(filtre)) (attente.delete(c), minuterie.retirer(minuteurs.get(c)), minuteurs.delete(c));
      return Promise.all([...enCours.entries()].filter(([c]) => c === filtre || c.startsWith(filtre)).map(([, p]) => p));
    },
    enAttente: (cle) => attente.has(cle) || enCours.has(cle),
    taille: () => attente.size + enCours.size,
  };
}

// Âge d'une frappe en millisecondes, mesuré sur la seule horloge de cet appareil au moment de l'envoi (revue de code du 29.11.2026) : la base
// en tire l'heure de la frappe sur la sienne. Un appareil qui retarde de 5 minutes n'est plus refusé 5 minutes durant. Sans heure : 0.
export function ageFrappe(frappeLe, maintenant = Date.now()) {
  const t = Date.parse(frappeLe || "");
  return Number.isFinite(t) ? Math.max(0, Math.round(maintenant - t)) : 0;
}
