// Écran WhatsApp fluide (29.11.2026, Jérémy : « pas fluide du tout », « rien de saccadé, à jour en temps réel même quand on reste dans
// une discussion »). Partie calcul, sans écran, testée par tests/gestion-whatsapp-fluide.test.js :
//   - ce qu'un lot d'événements Realtime demande de relire (la boîte, les messages de la conversation ouverte, tout ou seulement certains) ;
//   - la fusion des messages relus avec ceux déjà affichés (par id, dans l'ordre d'envoi) ;
//   - la bulle « en cours d'envoi » posée avant la réponse de la fonction, retirée dès que le vrai message est là (jamais de doublon) ;
//   - les fils gardés en mémoire pour passer d'une conversation à l'autre sans attendre le réseau.

// Identifiant d'une bulle posée par l'écran avant la réponse de whatsapp-envoi : jamais un id de la base.
export const PREFIXE_LOCAL = "local:";
export const estLocal = (m) => !!m && typeof m.id === "string" && m.id.startsWith(PREFIXE_LOCAL);

// Un événement Realtime (table + charge utile de supabase-js) réduit à ce qui compte pour l'écran. La charge utile ne sert qu'à savoir quoi
// relire, jamais comme contenu : l'écran relit la ligne avec la session de la personne (mêmes règles que la base).
export function lireEvenement(table, charge) {
  const neuf = (charge && charge.new) || {};
  const vieux = (charge && charge.old) || {};
  const type = (charge && charge.eventType) || "";
  if (table === "whatsapp_messages") {
    return { table, message: neuf.id || vieux.id || null, conversation: neuf.conversation_id || vieux.conversation_id || null, retire: type === "DELETE" };
  }
  if (table === "whatsapp_conversations") return { table, conversation: neuf.id || vieux.id || null };
  return { table };
}

// Ce qu'un lot d'événements demande pour la conversation ouverte : `tout` (relire ses messages), des `ids` précis, ou rien.
// Un message dont on ne sait pas la conversation (suppression sans l'ancienne ligne complète, charge utile absente en démonstration) fait
// tout relire : mieux vaut une lecture de trop qu'un message manqué.
export function planMessages(evenements, ouverte) {
  const plan = { tout: false, ids: [], retires: [] };
  if (!ouverte) return plan;
  for (const e of evenements || []) {
    if (!e || e.table !== "whatsapp_messages") continue;
    if (!e.conversation || !e.message) {
      plan.tout = true;
      continue;
    }
    if (e.conversation !== ouverte) continue;
    if (e.retire) plan.retires.push(e.message);
    else if (!plan.ids.includes(e.message)) plan.ids.push(e.message);
  }
  if (plan.tout) return { tout: true, ids: [], retires: [] };
  return plan;
}

const temps = (m) => Date.parse(m && m.envoye_le) || 0;
// Ordre d'un fil : date d'envoi, puis identifiant comparé octet par octet, comme `order by envoye_le, id` en base (un uuid se compare en
// Postgres comme sa forme texte en minuscules). Pas de localeCompare : son ordre ne suit pas celui de la base.
const parId = (a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const ordre = (a, b) => temps(a) - temps(b) || parId(a.id, b.id);
export const ordreMessages = ordre;

// ---- Page précédente d'un long fil (R371-03, relecture du 29.11.2026) ----------------------------------------------------------------------
// Les messages reçus sont datés à la seconde (Meta) : plusieurs messages d'une rafale ont la même date. Un curseur par date seule
// (« envoye_le < plus ancien affiché ») sautait ceux de la même seconde restés de l'autre côté de la coupure. Curseur composé (date, id),
// dans l'ordre de `ordre` : strictement avant = date plus ancienne, ou même date et identifiant plus petit.
export const curseurDe = (m) => (m && m.envoye_le ? { le: m.envoye_le, id: String(m.id || "") } : null);
export function avantCurseur(m, curseur) {
  if (!curseur) return true;
  const c = typeof curseur === "string" ? { le: curseur, id: "" } : curseur;
  const d = temps(m) - (Date.parse(c.le) || 0);
  if (d) return d < 0;
  return !!c.id && parId(m.id, c.id) < 0;
}
// Le même curseur pour PostgREST (`or`), valeurs entre guillemets (la date porte « : » et « . »).
export function filtreAvant(curseur) {
  if (!curseur) return null;
  const c = typeof curseur === "string" ? { le: curseur, id: "" } : curseur;
  const le = `"${String(c.le).replace(/"/g, "")}"`;
  return c.id ? `envoye_le.lt.${le},and(envoye_le.eq.${le},id.lt."${String(c.id).replace(/"/g, "")}")` : `envoye_le.lt.${le}`;
}

// Le même texte, aux espaces près : c'est ainsi qu'une bulle locale reconnaît le vrai message rangé par whatsapp-envoi.
const pareilTexte = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim();

// Le vrai message qui remplace une bulle locale. Avec un identifiant d'envoi (migration 135, WA-01) : le message qui porte le même, ou celui
// dont la fonction a rendu l'id (`message_id`, posé sur la bulle dès la réponse) ; deux « ok » envoyés de suite ne se confondent plus.
// Sans identifiant des deux côtés (base sans la migration) : sortant, envoyé depuis Gestion, même texte, rangé au plus tôt une minute avant.
export const remplaceLocal = (local, m) => {
  if (estLocal(m) || m.sens !== "sortant" || m.origine !== "gestion") return false;
  if (local.message_id && m.id === local.message_id) return true;
  if (local.envoi_id && m.envoi_id) return m.envoi_id === local.envoi_id;
  return pareilTexte(m.texte, local.texte) && temps(m) >= temps(local) - 60000;
};

// Un identifiant d'envoi (UUID v4) tiré dans le navigateur, gardé avec le brouillon pour un renvoi : la fonction ne fait partir qu'un message
// par identifiant. crypto.randomUUID manque avant iOS 15.4 : même format à partir de getRandomValues.
export function nouvelEnvoiId(c = globalThis.crypto) {
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const o = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(o);
  else for (let i = 0; i < 16; i++) o[i] = Math.floor(Math.random() * 256);
  o[6] = (o[6] & 0x0f) | 0x40;
  o[8] = (o[8] & 0x3f) | 0x80;
  const h = [...o].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Messages affichés + messages relus. `tout` : la liste relue remplace l'ancienne (une bulle locale encore en route reste, sauf si son vrai
// message est arrivé, ou si elle a plus de deux minutes : aucun envoi n'attend aussi longtemps sa réponse). Sinon les relus remplacent les
// mêmes ids, les nouveaux s'ajoutent, `retires` sortent. Toujours dans l'ordre d'envoi.
export const VIE_LOCALE_MS = 2 * 60 * 1000;
// `tronque` : la relecture complète s'est arrêtée aux 500 derniers messages ; les messages plus anciens déjà affichés (fil agrandi vers le haut,
// message cité par l'Assistant) restent.
export function fusionnerMessages(affiches, { relus = [], tout = false, retires = [], maintenant = Date.now(), tronque = false } = {}) {
  const plancher = tout && tronque && (relus || []).length ? Math.min(...relus.map(temps)) : null;
  const base = tout ? (affiches || []).filter((m) => (estLocal(m) && maintenant - temps(m) < VIE_LOCALE_MS) || (plancher !== null && !estLocal(m) && temps(m) < plancher)) : [...(affiches || [])];
  const parId = new Map(base.map((m) => [m.id, m]));
  for (const id of retires) parId.delete(id);
  for (const m of relus || []) if (m && m.id) parId.set(m.id, m);
  const liste = [...parId.values()];
  // Une bulle locale part dès que son vrai message est là : jamais deux fois le même message à l'écran.
  const reels = liste.filter((m) => !estLocal(m));
  return liste.filter((m) => !estLocal(m) || !reels.some((r) => remplaceLocal(m, r))).sort(ordre);
}

// La bulle posée tout de suite au toucher de « Envoyer » : sortante, depuis Gestion, « envoi en cours ».
export function bulleLocale({ conversationId, texte, maintenant = Date.now(), n = 0, envoiId = null }) {
  const le = new Date(maintenant).toISOString();
  return { id: `${PREFIXE_LOCAL}${maintenant}-${n}`, conversation_id: conversationId, sens: "sortant", origine: "gestion", type: "text", texte, medias: [], envoye_le: le, modifie_le: null, supprime_le: null, statut_envoi: "envoi", erreur_envoi: null, local: true, envoi_id: envoiId };
}

// Les fils récemment ouverts, gardés en mémoire (15 au plus) : rouvrir une conversation montre ses messages tout de suite, puis l'écran
// relit la base et complète sur place.
export function cacheFils({ max = 15 } = {}) {
  const fils = new Map();
  return {
    lire: (id) => (id && fils.has(id) ? fils.get(id) : null),
    garder(id, messages) {
      if (!id) return;
      fils.delete(id);
      fils.set(id, (messages || []).filter((m) => !estLocal(m)));
      while (fils.size > max) fils.delete(fils.keys().next().value);
    },
    oublier: (id) => fils.delete(id),
    vider: () => fils.clear(),
    taille: () => fils.size,
  };
}

// Une mise à jour sur place n'est possible que si l'écran affiché montre la même chose (même conversation, ou aucune) : sinon c'est une
// navigation, l'écran se refait.
export const surPlacePossible = ({ affichee = "", voulue = "" } = {}) => (affichee || "") === (voulue || "");

// Longues conversations : le fil ne montre que les FENETRE_MESSAGES derniers messages, puis s'agrandit d'autant à chaque « plus anciens ».
// La fenêtre est ancrée sur la date du plus ancien message montré (`depuis`) : un message qui arrive s'ajoute en bas sans faire sortir celui du
// haut (sinon le fil raccourcit par le haut à chaque message, mesuré le 29.11.2026). Le message cité par l'adresse (lien de l'Assistant) est
// toujours dans la fenêtre. Rend { debut, caches, depuis } : l'index du premier montré, le nombre de plus anciens non montrés, et l'ancre.
export const FENETRE_MESSAGES = 150;
export function fenetreMessages(messages, { taille = FENETRE_MESSAGES, cible = "", depuis = "" } = {}) {
  const n = (messages || []).length;
  let debut = Math.max(0, n - Math.max(1, taille));
  if (depuis) {
    const borne = Date.parse(depuis);
    const i = messages.findIndex((m) => temps(m) >= borne);
    debut = i < 0 ? debut : i;
  }
  const i = cible ? messages.findIndex((m) => m.id === cible) : -1;
  if (i >= 0 && i < debut) debut = Math.max(0, i - 10);
  return { debut, caches: debut, depuis: n ? messages[debut].envoye_le : "" };
}

// ---- Annonce aux lecteurs d'écran (R371-05, relecture du 29.11.2026) ---------------------------------------------------------------------
// Les messages du client arrivés dans la conversation ouverte depuis le dernier affiché, une annonce par lot. Rien pour les messages
// sortants, les statuts ni une fenêtre agrandie vers le haut (`connues` : bulles déjà affichées ; `dernierAvant` : id du dernier affiché).
export function entrantsArrives(messages = [], { connues = new Set(), dernierAvant = "" } = {}) {
  if (!dernierAvant) return 0;
  const i = messages.findIndex((m) => m && m.id === dernierAvant);
  if (i < 0) return 0;
  return messages.slice(i + 1).filter((m) => m && m.sens === "entrant" && !estLocal(m) && !connues.has(m.id)).length;
}
