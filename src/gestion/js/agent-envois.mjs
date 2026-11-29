// L'Assistant qui tient quand on change de fenêtre (29.11.2026, Jérémy : « l'Assistant bug si on change de fenêtre et qu'on revient »).
// Avant, la réponse en cours, le brouillon, les pièces jointes, la retouche d'une réponse au client et la position de lecture vivaient dans
// l'écran : un autre écran de Gestion, une autre conversation ou un redessin les perdaient, et la réponse finie n'apparaissait qu'en
// rouvrant la conversation. Ce module les garde hors de l'écran, pour toute la visite (et le brouillon pour l'onglet), par conversation.
// Logique sans écran, testée par node --test (tests/gestion-agent-envois.test.js).

// ---- Réponses en cours ------------------------------------------------------------------------------------------------------------------
// Une réponse demandée à la fonction « agent » vit ici, pas dans l'écran : l'écran s'y abonne quand il montre sa conversation et s'en
// détache quand il la quitte ; la lecture du flux continue. Au retour, l'écran rejoue ce qui est arrivé (étape en cours, texte du tour en
// cours, cartes) puis suit la suite en direct. Une réponse finie reste ici tant qu'aucun écran ne l'a montrée (une erreur arrivée pendant
// qu'on était ailleurs se dit au retour), dix minutes au plus.
export const NOUVELLE = "nouvelle";
const GARDE_MS = 10 * 60 * 1000;
const envois = new Map();

const maintenant = () => Date.now();

function purger(t = maintenant()) {
  for (const [cle, e] of envois) if (e.fini && t - e.finLe > GARDE_MS) envois.delete(cle);
}

// L'envoi de la conversation `cle` (son id, ou NOUVELLE avant que la fonction l'ait créée), en cours ou fini et pas encore montré.
export function envoiDe(cle) {
  purger();
  return (cle && envois.get(cle)) || null;
}
export const envoiEnCours = (cle) => {
  const e = envoiDe(cle);
  return !!e && !e.fini;
};

// Lance une réponse. `executer(surEvenement)` lit le flux et rend { ok } ou { erreur } ; `apres(envoi)` (facultatif) fait ce qui doit avoir
// lieu même si aucun écran ne regarde (titre de la conversation, bandeau du crédit). Rend l'envoi, ou null si une réponse est déjà en cours
// dans cette conversation (double envoi impossible, même depuis un écran refait).
export function lancerEnvoi({ cle, executer, apres = null, horloge = maintenant }) {
  if (envoiEnCours(cle)) return null;
  const envoi = {
    cle,
    conversationId: cle === NOUVELLE ? null : cle,
    evenements: [],
    etape: "",
    texte: "",
    fini: false,
    resultat: null,
    vu: false,
    debut: horloge(),
    finLe: 0,
    ecouteurs: new Set(),
    promesse: null,
  };
  envois.set(cle, envoi);
  const prevenir = (ev) => {
    for (const f of [...envoi.ecouteurs]) {
      try {
        f(ev, envoi);
      } catch (err) {
        // Un écran qui lève ne coupe pas la lecture du flux : l'erreur reste visible dans la console.
        console.error("agent : écran", err);
      }
    }
  };
  const surEvenement = (ev) => {
    if (!ev || typeof ev !== "object") return;
    envoi.evenements.push(ev);
    noterEvenement(envoi, ev);
    if (ev.t === "conversation" && ev.id && ev.id !== envoi.cle) {
      // La conversation est créée (ou remplacée par une discussion neuve) : l'envoi suit son id.
      if (envois.get(envoi.cle) === envoi) envois.delete(envoi.cle);
      envoi.cle = ev.id;
      envois.set(ev.id, envoi);
    }
    // L'id de la conversation (créée, ou celle qui en remplace une pleine) : le titre, le fil relu et les avis de la fin s'y rangent.
    if (ev.t === "conversation" && ev.id) envoi.conversationId = ev.id;
    prevenir(ev);
  };
  envoi.promesse = (async () => {
    let r;
    try {
      r = await executer(surEvenement);
    } catch {
      r = { erreur: "coupure" };
    }
    envoi.resultat = r || { erreur: "coupure" };
    if (apres) {
      try {
        await apres(envoi);
      } catch (err) {
        console.error("agent : après la réponse", err);
      }
    }
    envoi.fini = true;
    envoi.finLe = horloge();
    prevenir({ t: "__fin" });
    prevenirPastille();
    return envoi.resultat;
  })();
  return envoi;
}

// Ce que l'écran a besoin de savoir à tout moment, sans rejouer : l'outil en cours et le texte du tour en cours (pas encore gardé en base
// tant que le tour n'est pas fini).
// Les événements du flux qui posent un élément à eux dans le fil (pas du texte) : carte, frise, vouchers, souvenir retenu (migration 186).
export const EVENEMENTS_ITEM = ["carte", "planning", "vouchers", "souvenir"];
export const estEvenementItem = (ev) => !!ev && EVENEMENTS_ITEM.includes(ev.t);

export function noterEvenement(envoi, ev) {
  if (ev.t === "etape") (envoi.etape = ev.outil || ""), (envoi.texte = "");
  else if (ev.t === "texte") envoi.texte += ev.delta || "";
  else if (estEvenementItem(ev)) envoi.texte = "";
}

export function suivreEnvoi(envoi, fn) {
  envoi.ecouteurs.add(fn);
  return () => envoi.ecouteurs.delete(fn);
}

// L'écran a montré la fin (réponse relue, erreur dite) : l'envoi peut partir.
export function oublierEnvoi(envoi) {
  if (!envoi) return;
  envoi.vu = true;
  if (envoi.fini && envois.get(envoi.cle) === envoi) envois.delete(envoi.cle);
  prevenirPastille();
}

// ---- Pastille de l'onglet Assistant (vague 2, décision de Jérémy du 29.11.2026) -------------------------------------------------------
// Une réponse finie pendant qu'on était ailleurs : l'onglet le montre jusqu'à l'ouverture de la conversation. Dans la visite, ce registre
// le sait ; d'un autre appareil, la base le dit (agent_reponses_non_vues, migration 143, lue par le magasin). `serveur` : ces lignes.
const ecouteursPastille = new Set();
function prevenirPastille() {
  for (const f of [...ecouteursPastille]) {
    try {
      f(pastilleAssistant());
    } catch (err) {
      console.error("agent : pastille", err);
    }
  }
}
export function reponsesNonVues() {
  purger();
  return [...envois.values()].filter((e) => e.fini && !e.vu).map((e) => e.conversationId || e.cle);
}
// Les lignes de la base (agent_reponses_non_vues), relues par chargerPastille : au démarrage, au retour sur l'onglet, sur un signal en direct.
let serveurNonVues = [];
let lectureEnVol = null;
// Les conversations vues à l'instant (ouvertes, ou réponse lue à l'écran) : une relecture partie avant l'effacement en base ne les remet pas.
const vuesRecentes = new Map();
const VUE_MS = 15_000;
export function chargerPastille(store) {
  if (!store || typeof store.agentReponsesNonVues !== "function") return Promise.resolve();
  if (lectureEnVol) return lectureEnVol;
  lectureEnVol = store
    .agentReponsesNonVues()
    .then((l) => {
      const t = Date.now();
      serveurNonVues = (Array.isArray(l) ? l : []).filter((x) => !(vuesRecentes.get(x.conversation_id) > t - VUE_MS && String(x.fini_le || "") <= new Date(vuesRecentes.get(x.conversation_id)).toISOString()));
      prevenirPastille();
    })
    .catch(() => {})
    .finally(() => (lectureEnVol = null));
  return lectureEnVol;
}
export const dansPastille = (id) => serveurNonVues.some((l) => l.conversation_id === id);
// L'ouverture d'une conversation la retire tout de suite (la base l'efface aussi, agent_reponse_vue).
export function pastilleVue(conversationId) {
  vuesRecentes.set(conversationId, Date.now());
  const avant = serveurNonVues.length;
  serveurNonVues = serveurNonVues.filter((l) => l.conversation_id !== conversationId);
  if (serveurNonVues.length !== avant) prevenirPastille();
}
// Le nombre à montrer sur l'onglet : conversations distinctes, de la visite ou de la base.
// `entites` (R372-02) : les entreprises dont l'Assistant est affiché (l'active, et l'autre en espace unifié) ; une réponse finie dans une
// autre entreprise ne compte pas ici. Sans liste : tout compte.
export function pastilleAssistant(serveur = serveurNonVues, { entites = null } = {}) {
  const permise = (id) => !entites || entites.includes(id);
  const locales = [...envois.values()].filter((e) => e.fini && !e.vu && (!e.entiteId || permise(e.entiteId))).map((e) => e.conversationId || e.cle);
  purger();
  return new Set([...locales, ...(serveur || []).filter((l) => l && l.conversation_id && (!l.entite_id || permise(l.entite_id))).map((l) => l.conversation_id)]).size;
}
export function ecouterPastille(fn) {
  ecouteursPastille.add(fn);
  return () => ecouteursPastille.delete(fn);
}

// Pour les tests.
export function _viderEnvois() {
  envois.clear();
}

// ---- Mémoire par conversation -----------------------------------------------------------------------------------------------------------
// Brouillon, pièces jointes choisies, position de lecture, réponses au client retouchées, dernier fil lu (affiché tout de suite à la
// réouverture, puis relu). Le brouillon est aussi gardé dans l'onglet (sessionStorage) : il survit à un rechargement.
const memoires = new Map();
const CLE_BROUILLON = (cle) => `gestion-agent-brouillon:${cle}`;

export function memoire(cle) {
  const k = cle || NOUVELLE;
  if (!memoires.has(k)) memoires.set(k, { pieces: [], lecture: null, fil: null, reponses: new Map(), ouvertes: new Set() });
  return memoires.get(k);
}

// La conversation nouvelle a reçu son id : ce qui était gardé sous « nouvelle » passe sous l'id (brouillon compris).
export function renommerMemoire(de, vers, stockage = sessionStorageSur()) {
  if (!de || !vers || de === vers) return;
  const m = memoires.get(de);
  if (m) (memoires.delete(de), memoires.set(vers, m));
  const b = lireBrouillon(de, stockage);
  if (b) (garderBrouillon(vers, b, stockage), garderBrouillon(de, "", stockage));
}

function sessionStorageSur() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}
export function lireBrouillon(cle, stockage = sessionStorageSur()) {
  try {
    return (stockage && stockage.getItem(CLE_BROUILLON(cle || NOUVELLE))) || "";
  } catch {
    return "";
  }
}
export function garderBrouillon(cle, texte, stockage = sessionStorageSur()) {
  try {
    if (!stockage) return;
    if (texte && texte.trim()) stockage.setItem(CLE_BROUILLON(cle || NOUVELLE), texte.slice(0, 8000));
    else stockage.removeItem(CLE_BROUILLON(cle || NOUVELLE));
  } catch {
    // stockage refusé ou plein : le brouillon reste en mémoire de l'écran
  }
}

export function _viderMemoires() {
  memoires.clear();
}

// ---- Fil affiché par clés ---------------------------------------------------------------------------------------------------------------
// Chaque élément du fil a une clé stable et une signature : un élément dont la signature n'a pas changé garde son nœud (pas de clignotement,
// pas de saut, une réponse au client retouchée ou un détail ouvert restent tels quels). Les clés viennent du contenu, pas de l'ordre : la
// bulle montrée pendant le flux et celle relue en base ont la même clé, le passage de l'une à l'autre ne redessine rien.
export function empreinte(texte) {
  let h = 0x811c9dc5;
  const s = String(texte ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

const contenuCle = (it) => {
  if (it.genre === "carte") return (it.carte && it.carte.id) || "";
  if (it.genre === "pieces") return (it.fichiers || []).map((f) => f.id || f.nom).join(",");
  if (it.genre === "planning") return empreinte(JSON.stringify(it.planning || null));
  if (it.genre === "vouchers") return empreinte(JSON.stringify(it.vouchers || null));
  if (it.genre === "souvenir") return (it.souvenir && it.souvenir.id) || "";
  return empreinte(String(it.texte || "").trim());
};

// Les clés d'une liste d'éléments du fil (filDepuis) : genre, contenu, et rang parmi les éléments identiques (deux « Oui » de suite).
export function clesDuFil(items = []) {
  const vus = new Map();
  return items.map((it) => {
    const base = `${it.genre}:${contenuCle(it)}`;
    const n = vus.get(base) || 0;
    vus.set(base, n + 1);
    return n ? `${base}:${n}` : base;
  });
}

// La signature d'une carte : ce que la base peut changer (statut, données, avertissements, qui a décidé).
export const signatureCarte = (c) => (c ? empreinte(JSON.stringify([c.statut, c.titre, c.donnees, c.avertissements, c.decide_par || null, c.decide_le || null])) : "");

// Place `noeuds` comme enfants de `parent`, dans cet ordre, en ne déplaçant que ce qui n'est pas déjà à sa place et en retirant le reste.
// Un nœud déjà au bon endroit n'est pas touché (le navigateur ne le refait pas, ne recharge pas ses images, garde le texte d'un champ).
// Rend le nombre de nœuds insérés ou déplacés.
export function placerEnfants(parent, noeuds) {
  let poses = 0;
  const voulus = new Set(noeuds);
  for (const n of [...parent.childNodes]) if (!voulus.has(n)) n.remove();
  for (let i = 0; i < noeuds.length; i++) {
    const ici = parent.childNodes[i] || null;
    if (ici === noeuds[i]) continue;
    parent.insertBefore(noeuds[i], ici);
    poses++;
  }
  return poses;
}

// ---- État de la conversation au retour ---------------------------------------------------------------------------------------------------
// Ce que l'écran montre d'une conversation qu'il n'a pas lancée lui-même (rechargement, autre appareil, réponse coupée par la mise en
// arrière-plan de l'iPhone) : « en cours » tant que la base dit la conversation prise ; « interrompue » si la base ne la dit plus prise et
// que le dernier message gardé attend encore sa réponse (la fonction s'est arrêtée) ; sinon rien.
export function etatReponse({ enCoursBase = false, messages = [] } = {}) {
  if (enCoursBase) return "en_cours";
  const dernier = messages.length ? messages[messages.length - 1] : null;
  if (!dernier) return "";
  const blocs = Array.isArray(dernier.contenu) ? dernier.contenu : [];
  if (dernier.role === "user") return "interrompue";
  if (dernier.role === "assistant" && blocs.some((b) => b && b.type === "tool_use")) return "interrompue";
  return "";
}

// ---- Messages plus anciens ---------------------------------------------------------------------------------------------------------------
// Le magasin rend les 400 derniers messages et `plusAnciens` (store-supabase.mjs, agentFil, demandé à la session WhatsApp le 29.11.2026).
// Une relecture (réponse finie, signal en direct) rend de nouveau les 400 derniers : les pages plus anciennes déjà chargées par la personne
// sont gardées devant, sans doublon. Seulement quand la relecture dit qu'il y en a d'autres avant (sinon elle rend tout) et pour des ids
// numériques (la base ; la démonstration a des ids texte et rend toujours tout).
export function fusionnerFil(ancien, lu) {
  if (!lu) return ancien;
  if (!ancien || !lu.plusAnciens || !lu.messages || !lu.messages.length) return lu;
  const premier = lu.messages[0].id;
  if (typeof premier !== "number") return lu;
  const avant = (ancien.messages || []).filter((m) => typeof m.id === "number" && m.id < premier);
  if (!avant.length) return lu;
  return { ...lu, messages: [...avant, ...lu.messages], plusAnciens: !!ancien.plusAnciens };
}
