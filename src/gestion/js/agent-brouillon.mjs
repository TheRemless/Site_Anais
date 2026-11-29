// Le brouillon de l'Assistant suit la personne sur ses appareils (décision de Jérémy du 29.11.2026, vague 2, migration 142).
// Le stockage de l'onglet (sessionStorage, agent-envois.mjs) reste la première source : affichage immédiat, hors connexion. La base est la
// copie partagée, écrite 800 ms après la dernière frappe (tout de suite en quittant), jamais à chaque touche. Au retour, la plus récente
// gagne par l'heure du serveur (maj_le), et jamais contre un texte en cours de frappe. Une version tapée avant celle de la base (appareil
// revenu en ligne) est refusée par la base : elle ne l'écrase pas, l'écran la propose (même règle que WhatsApp, R371-10). L'appareil envoie
// l'âge de sa frappe, mesuré sur sa seule horloge, jamais l'heure : la base la recalcule sur la sienne, une horloge décalée ne compte pas.
// Logique sans écran, testée par tests/gestion-assistant-vague2.test.js.
import { NOUVELLE, lireBrouillon, garderBrouillon } from "./agent-envois.mjs";

export const DELAI_MS = 800;
// Une frappe de moins de 5 s : la personne écrit, son texte ne se remplace pas.
export const FRAPPE_MS = 5000;

const CLE_META = (cle) => `gestion-agent-brouillon-meta:${cle || NOUVELLE}`;
function sessionSure() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

// Deux heures du serveur (ISO, microsecondes possibles) : la date d'abord, le texte départage les microsecondes.
const plusRecent = (a, b) => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return x !== y ? x > y : String(a) > String(b);
};

// Que faire du brouillon d'une conversation à la relecture de la base ? `local` : le texte de l'appareil ; `sale` : modifié depuis la
// dernière écriture réussie ; `enFrappe` : la personne écrit ; `majServeur` : l'heure serveur de la dernière écriture ou lecture prise ;
// `distant` : la ligne de la base ({ texte, maj_le, pieces }) ou null. Rend { action: "garder" | "ecrire" | "prendre" | "vider", ... }.
export function reconcilier({ local = "", sale = false, enFrappe = false, majServeur = null, distant = null } = {}) {
  const aLocal = !!String(local || "").trim();
  if (sale || enFrappe) return { action: aLocal || sale ? "ecrire" : "garder" };
  if (!distant) {
    // Écrit ici puis disparu de la base : envoyé (ou effacé) sur un autre appareil. Jamais écrit : un texte tapé hors connexion, à écrire.
    if (majServeur && aLocal) return { action: "vider" };
    return { action: aLocal ? "ecrire" : "garder" };
  }
  if (distant.texte === local) return { action: "garder", majServeur: distant.maj_le };
  if (!majServeur || plusRecent(distant.maj_le, majServeur)) return { action: "prendre", texte: distant.texte, majServeur: distant.maj_le, pieces: Number(distant.pieces) || 0 };
  return { action: "ecrire" };
}

// Âge d'une frappe en millisecondes, sur la seule horloge de cet appareil (même calcul que ageFrappe de WhatsApp). Sans heure connue : 0.
export function ageFrappe(frappe, maintenant) {
  const t = Number(frappe);
  return t > 0 ? Math.max(0, Math.round(maintenant - t)) : 0;
}

// `depot` : { lire(entiteId) -> [{ conversation_id, texte, maj_le, pieces }], garder({ entite_id, conversation_id, texte, pieces, frappe_il_y_a_ms }) -> { ok, maj_le } }
// (le magasin : agentBrouillons, agentGarderBrouillon). Sans dépôt (démonstration, magasin d'avant), tout reste local, comme avant.
// `surConflit(cle, { texteIci, texteBase, pieces })` : la base a gardé une version tapée après celle de cet appareil (même règle que WhatsApp,
// R371-10). Le texte de l'appareil n'est pas écrasé en base ; l'écran le propose (« Remettre le texte de cet appareil »).
export function creerSynchro({ depot = null, entiteId, delai = DELAI_MS, maintenant = () => Date.now(), minuteur = setTimeout, annuler = clearTimeout, stockage = sessionSure(), surConflit = () => {} } = {}) {
  const etats = new Map();
  const meta = (cle) => {
    const k = cle || NOUVELLE;
    if (!etats.has(k)) {
      let m = { sale: false, majServeur: null, frappe: 0 };
      try {
        const lu = stockage && JSON.parse(stockage.getItem(CLE_META(k)) || "null");
        if (lu && typeof lu === "object") m = { sale: !!lu.sale, majServeur: lu.majServeur || null, frappe: Number(lu.frappe) || 0 };
      } catch {
        // méta illisible : on repart de zéro, la base départage
      }
      etats.set(k, { ...m, minuterie: null, pieces: 0, enVol: null });
    }
    return etats.get(k);
  };
  const noter = (cle, e) => {
    try {
      if (stockage) stockage.setItem(CLE_META(cle || NOUVELLE), JSON.stringify({ sale: e.sale, majServeur: e.majServeur, frappe: e.frappe || 0 }));
    } catch {
      // stockage plein ou refusé : la méta vit pour la visite
    }
  };
  const idConv = (cle) => (cle && cle !== NOUVELLE ? cle : null);

  async function ecrire(cle) {
    const e = meta(cle);
    if (e.minuterie) (annuler(e.minuterie), (e.minuterie = null));
    if (!depot || !entiteId) return false;
    const texte = lireBrouillon(cle, stockage);
    const gen = e.gen || 0;
    try {
      const frappe_il_y_a_ms = ageFrappe(e.frappe, maintenant());
      const r = await (e.enVol = depot.garder({ entite_id: entiteId, conversation_id: idConv(cle), texte, pieces: e.pieces, frappe_il_y_a_ms }));
      if (r && r.refuse === "plus_recent") {
        // Tapé ailleurs après : la version de la base prend la place, celle d'ici reste proposée. Retapé entre-temps : rien ne bouge, la
        // frappe suivante (plus récente) passera.
        if (lireBrouillon(cle, stockage) !== texte || (e.gen || 0) !== gen) return false;
        garderBrouillon(cle, r.texte || "", stockage);
        e.sale = false;
        e.majServeur = r.maj_le || e.majServeur;
        noter(cle, e);
        surConflit(cle, { texteIci: texte, texteBase: r.texte || "", pieces: Number(r.pieces) || 0 });
        return false;
      }
      if (!r || r.ok === false) return false;
      // Envoyé entre-temps : cette écriture ne compte plus (envoye l'efface derrière).
      if ((e.gen || 0) !== gen) return false;
      e.majServeur = r.maj_le || e.majServeur;
      // Tapé pendant l'écriture : reste à écrire (la frappe a relancé la minuterie).
      if (lireBrouillon(cle, stockage) === texte) e.sale = false;
      noter(cle, e);
      return true;
    } catch {
      // Hors connexion, panne : le texte reste sur l'appareil, marqué à écrire ; la prochaine relecture ou frappe le renvoie.
      return false;
    } finally {
      e.enVol = null;
    }
  }

  return {
    // Une frappe : gardée dans l'onglet tout de suite, en base après `delai` sans frappe.
    taper(cle, texte, { pieces = 0 } = {}) {
      garderBrouillon(cle, texte, stockage);
      const e = meta(cle);
      e.sale = true;
      e.pieces = pieces;
      e.frappe = maintenant();
      noter(cle, e);
      if (e.minuterie) annuler(e.minuterie);
      if (depot) e.minuterie = minuteur(() => ecrire(cle), delai);
    },
    // Quitter la conversation, cacher l'onglet, fermer la page : l'écriture en attente part tout de suite.
    async vider(cle) {
      const e = meta(cle);
      if (e.sale && depot) return ecrire(cle);
      return false;
    },
    async viderTout() {
      await Promise.all([...etats.keys()].map((k) => this.vider(k)));
    },
    // Le message est parti : la base a vidé le brouillon dans la même transaction (migration 142), l'appareil oublie le sien.
    envoye(cle) {
      const e = meta(cle);
      if (e.minuterie) (annuler(e.minuterie), (e.minuterie = null));
      e.gen = (e.gen || 0) + 1;
      // Une écriture partie avant l'envoi et arrivée en base après la prise est refusée par la base : la prise laisse une trace à l'heure de
      // l'envoi (migration 142). Rien à effacer derrière : un effacement « maintenant » écraserait un texte tapé depuis sur un autre appareil.
      e.sale = false;
      e.majServeur = null;
      e.pieces = 0;
      garderBrouillon(cle, "", stockage);
      noter(cle, e);
    },
    // La conversation neuve a reçu son id : son état passe sous l'id (le texte, lui, est renommé par renommerMemoire).
    renommer(de, vers) {
      if (!de || !vers || de === vers || !etats.has(de)) return;
      etats.set(vers, etats.get(de));
      etats.delete(de);
      noter(vers, etats.get(vers));
      try {
        if (stockage) stockage.removeItem(CLE_META(de));
      } catch {
        // rien
      }
    },
    // Relit la base et applique la règle à chaque conversation connue ici ou là-bas. `enFrappe(cle)` : la personne écrit dans ce champ.
    // Rend [{ cle, texte, pieces }] pour les brouillons pris de la base (à montrer si leur conversation est affichée).
    async relire({ enFrappe = () => false, cles = [] } = {}) {
      if (!depot || !entiteId) return [];
      let lignes;
      try {
        lignes = (await depot.lire(entiteId)) || [];
      } catch {
        return [];
      }
      const parCle = new Map(lignes.map((l) => [l.conversation_id || NOUVELLE, l]));
      const toutes = new Set([...parCle.keys(), ...etats.keys(), ...cles]);
      const pris = [];
      for (const cle of toutes) {
        const e = meta(cle);
        if (e.enVol) continue;
        const frappe = enFrappe(cle) || maintenant() - e.frappe < FRAPPE_MS;
        const d = reconcilier({ local: lireBrouillon(cle, stockage), sale: e.sale, enFrappe: frappe, majServeur: e.majServeur, distant: parCle.get(cle) || null });
        if (d.majServeur) e.majServeur = d.majServeur;
        if (d.action === "prendre") {
          garderBrouillon(cle, d.texte, stockage);
          e.sale = false;
          pris.push({ cle, texte: d.texte, pieces: d.pieces });
        } else if (d.action === "vider") {
          garderBrouillon(cle, "", stockage);
          e.majServeur = null;
          pris.push({ cle, texte: "", pieces: 0 });
        } else if (d.action === "ecrire" && !frappe) {
          e.sale = true;
          ecrire(cle);
        }
        noter(cle, e);
      }
      return pris;
    },
    _etat: (cle) => meta(cle),
  };
}

// Le dépôt du magasin, s'il sait faire (méthodes demandées à la session WhatsApp, propriétaire de store-*.mjs) ; sinon null.
export function depotDuMagasin(store) {
  if (!store || typeof store.agentBrouillons !== "function" || typeof store.agentGarderBrouillon !== "function") return null;
  return { lire: (entiteId) => store.agentBrouillons(entiteId), garder: (x) => store.agentGarderBrouillon(x) };
}
