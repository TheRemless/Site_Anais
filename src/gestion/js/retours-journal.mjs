// Le journal d'usage (refonte, lot Signaler, 06.12.2026). ÉTEINT tant que la personne n'a pas touché « Accepter » sur « Ce que l'outil note ».
// Il ne garde que des codes de retours-codes.mjs : des écrans ouverts, des familles de gestes, des refus, des abandons, la durée d'une tâche
// (outil ouvert seulement, une pause de plus de 60 s ne compte pas) et ce qui suit une proposition de l'Assistant. JAMAIS le texte d'un bouton,
// d'un champ ou d'un message, un nom, un numéro ni un montant : le code ne lit un titre de fenêtre que pour le ranger dans une famille, puis l'oublie.
// Les paquets partent toutes les minutes (file locale hors réseau, rejouables sans doublon). Pause et effacement par la personne, à tout moment.
import { etat } from "./etat.mjs";
import { acces } from "./retours-envoi.mjs";
import { fileJournal, accordLocal } from "./retours-file.mjs";
import { ecranDe, decouperPaquets, identifiant, DELAI_MAIN_MS, TACHES_MANUELLES } from "./retours-calc.mjs";
import { GESTES, BORNES } from "./retours-codes.mjs";

const PAUSE_MAX_MS = 60_000;
const ENVOI_MS = 60_000;
const TAMPON_MAX = 400;

const S = { actif: false, uid: null, evenements: [], taches: [], propositions: [], lignes: [], ecouteurs: [], minuterie: null, accord: null };
let tache = null;
let actifMs = 0;
let dernierGeste = Date.now();
let propos = null; // la proposition de l'Assistant en attente de décision
let precedent = { ecran: null, ts: 0 };
let trace = null;

const maintenant = () => new Date().toISOString();
const heure = () => new Date().toTimeString().slice(0, 5);
const telephone = () => (matchMedia("(min-width: 900px)").matches ? "bureau" : "tel");
// Le côté de l'éditeur (boîte et usage) n'entre pas dans le journal : ce qu'il lit n'est pas ce qu'on mesure.
const cotéJeremy = () => /^#\/retours\/(boite|usage)/.test(location.hash);

// ---- Noter ----
function noter(genre, code = null, extra = {}) {
  // Une ligne sans entreprise ferait refuser tout le paquet par la base : elle n'est pas notée.
  if (!S.actif || cotéJeremy() || !etat.entiteId) return;
  const e = { cree_le: maintenant(), h: heure(), ecran: ecranDe(location.hash), genre, code, entite_id: etat.entiteId || null, appareil: telephone(), ...extra };
  S.lignes.push(e);
  S.evenements.push({ cree_le: e.cree_le, ecran: e.ecran, genre, code, entite_id: e.entite_id, appareil: e.appareil });
  if (S.lignes.length > 60) S.lignes.shift();
  if (S.evenements.length > TAMPON_MAX) S.evenements.shift();
}

// ---- Les tâches mesurées ----
const tic = () => {
  const n = Date.now();
  if (!document.hidden) actifMs += Math.min(n - dernierGeste, PAUSE_MAX_MS);
  dernierGeste = n;
};
function commencer(type, touchers = 1) {
  if (!S.actif || cotéJeremy()) return;
  if (tache) {
    if (tache.type === type) return;
    finir("abandon");
  }
  tic();
  tache = { type, a0: actifMs, touchers, saisi: false, refus: 0, valide: false, entite_id: etat.entiteId || null, debut: maintenant() };
  // Une tâche manuelle qui suit de près une proposition quittée : la proposition a été refaite à la main (déduit, jamais certain).
  if (propos && propos.carte && propos.quitte && TACHES_MANUELLES.includes(type) && Date.now() - propos.quitte < DELAI_MAIN_MS) trancher("main");
}
function finir(issue) {
  if (!tache) return;
  tic();
  const x = tache;
  tache = null;
  if (!S.actif) return;
  // Ouvrir puis refermer sans rien faire n'est pas une tâche.
  if (issue === "abandon" && !x.saisi && !x.refus && x.touchers <= 2) return;
  const secondes = Math.min(BORNES.secondesTacheMax, Math.max(1, Math.round((actifMs - x.a0) / 1000)));
  S.taches.push({ type: x.type, issue, secondes, touchers: Math.min(BORNES.touchersMax, x.touchers), refus: Math.min(BORNES.refusMax, x.refus), commence_le: x.debut, entite_id: x.entite_id });
  noter(issue === "fini" ? "fini" : "abandon");
}

// ---- L'Assistant : ce que devient une proposition ----
function trancher(issue, champs = 0) {
  const p = propos;
  propos = null;
  if (!p || !S.actif) return;
  S.propositions.push({ issue, champs: Math.min(50, champs), cree_le: maintenant(), entite_id: etat.entiteId || null });
}

// ---- La famille d'un geste : jamais son texte ----
function codeDuClic(el) {
  if (el.closest("[data-dire], .bouton-dire, .bouton-dire-colonne")) return "dire";
  if (el.closest("#toasts") && el.closest(".toast-action")) return "defaire";
  if (el.closest(".agent-carte")) {
    const t = (el.textContent || "").toLowerCase();
    if (el.classList.contains("principal")) return "as-valider";
    if (/vérifier|verifier|check first/.test(t)) return "as-verifier";
    if (/écarter|ecarter|ignorer|dismiss|refuser|décliner|decline/.test(t)) return "as-ecarter";
  }
  if (el.matches(".modal-tete button, .modal-fermer, [data-fermer]")) return "fermer";
  if (el.matches(".onglet, [data-cle]")) return el.dataset.cle === "plus" ? "menu" : "onglet";
  if (el.matches("a[href^='#']")) return "lien";
  if (el.matches("input[type=checkbox], input[type=radio], select, summary")) return "choix";
  if (el.matches("input, textarea")) return "champ";
  if (el.type === "submit") return /enregistr|save/i.test(el.textContent || "") ? "enregistrer" : "envoyer";
  if (/annuler|cancel/i.test(el.textContent || "")) return "annuler";
  return "bouton";
}

// ---- Écoute ----
function ecouter(cible, type, fn, options) {
  cible.addEventListener(type, fn, options);
  S.ecouteurs.push(() => cible.removeEventListener(type, fn, options));
}
const typeFenetre = (titre) => {
  if (/encaiss|collect|paiement|payment/i.test(titre)) return "encaisser";
  if (/voucher/i.test(titre)) return "voucher";
  if (/devis|quote/i.test(titre)) return "devis";
  if (/commission/i.test(titre)) return "commission";
  if (/confirmation/i.test(titre)) return "confirmation";
  return null;
};
function mettreEnPlace() {
  // Les derniers gestes, que Signaler peut joindre (la personne coche ou non).
  if (window.G_SIGNALER) window.G_SIGNALER.gestes = () => S.lignes.slice();
  precedent = { ecran: ecranDe(location.hash), ts: Date.now() };
  noter("ecran");
  if (/^#\/soir/.test(location.hash)) commencer("soir");
  if (/^#\/dossiers\/nouveau/.test(location.hash)) commencer("nouveau");
  ecouter(window, "click", (ev) => {
    const el = ev.target && ev.target.closest && ev.target.closest("button, a[href], summary, input, select, textarea, [role=button]");
    if (!el || el.disabled || el.closest(".rt-fond") || cotéJeremy()) return;
    tic();
    const code = codeDuClic(el);
    if (!GESTES.includes(code)) return;
    if (tache) {
      tache.touchers++;
      if (code === "envoyer" || code === "enregistrer" || (el.classList.contains("principal") && el.type !== "submit")) tache.valide = true;
    }
    noter("geste", code);
    if (code === "as-verifier" && propos) propos.corrige = true;
    if (code === "as-valider" && propos && propos.carte) trancher(propos.corrige ? "corrigee" : "telle", propos.corrige ? 1 : 0);
    else if (code === "as-ecarter" && propos && propos.carte) trancher("abandon");
  }, true);
  ecouter(window, "submit", (ev) => {
    const f = ev.target;
    if (!f || !f.closest || f.closest(".rt-fond") || cotéJeremy()) return;
    if (f.matches(".agent-saisie, .dire-compo")) {
      noter("geste", "as-envoyer");
      if (propos && propos.carte) trancher("redemande");
      // Une réponse de l'Assistant avec une action à décider devient une proposition en attente (surveillée plus bas).
      propos = { ts: Date.now(), attend: true, carte: false };
      return;
    }
    if (tache) {
      tache.valide = true;
      tache.saisi = true;
    }
  }, true);
  ecouter(window, "input", (ev) => {
    if (tache && ev.target && !(ev.target.closest && ev.target.closest(".rt-fond"))) tache.saisi = true;
  }, true);
  ecouter(window, "keydown", () => tache && tic(), true);
  ecouter(document, "visibilitychange", () => {
    if (document.hidden) {
      tic();
      envoyer();
    } else dernierGeste = Date.now();
  });
  ecouter(window, "pagehide", () => envoyer());
  ecouter(window, "hashchange", () => {
    tic();
    const code = ecranDe(location.hash);
    if (code === precedent.ecran) return;
    if (trace && trace === code && Date.now() - precedent.ts < 6000) noter("allerretour");
    trace = precedent.ecran;
    precedent = { ecran: code, ts: Date.now() };
    noter("ecran");
    if (tache && tache.type === "nouveau" && code !== "nouveau") finir(code === "dossier" && tache.valide ? "fini" : "abandon");
    else if (tache && tache.type === "soir" && code !== "soir") finir(tache.valide ? "fini" : "abandon");
    if (propos && code !== "agent" && !propos.quitte) propos.quitte = Date.now();
    if (code === "nouveau") commencer("nouveau");
    if (code === "soir") commencer("soir");
  });
  // Les fenêtres (encaisser, voucher, devis, commission, confirmation), les refus de saisie et les recherches sans résultat sont lus dans la page.
  let fenetreVue = false;
  let erreurVue = "";
  const obs = new MutationObserver(() => {
    if (propos && propos.attend && document.querySelector(".agent-carte .principal")) Object.assign(propos, { attend: false, carte: true });
    const fonds = [...document.querySelectorAll(".modal-fond:not(.rt-fond)")];
    const m = fonds.length ? fonds[fonds.length - 1].querySelector(".modal") : null;
    if (m && !fenetreVue) {
      fenetreVue = true;
      const type = typeFenetre((m.querySelector("h2") || {}).textContent || "");
      if (type) commencer(type);
    } else if (!m && fenetreVue) {
      fenetreVue = false;
      setTimeout(() => {
        if (!document.querySelector(".modal-fond") && tache && !["nouveau", "soir"].includes(tache.type)) finir(tache.valide ? "fini" : "abandon");
      }, 60);
    }
    const e = document.querySelector(".erreur-form[role=alert]:not([hidden]), .modal .erreur-form:not([hidden])");
    const texte = e ? e.textContent : "";
    if (texte && texte !== erreurVue && !e.closest(".rt-fond")) {
      if (tache) {
        tache.refus++;
        tache.valide = false;
      }
      noter("refus", "champ");
    }
    erreurVue = texte;
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  S.ecouteurs.push(() => obs.disconnect());
  S.minuterie = setInterval(() => envoyer(), ENVOI_MS);
  S.ecouteurs.push(() => clearInterval(S.minuterie));
}
function arreter() {
  if (window.G_SIGNALER) window.G_SIGNALER.gestes = () => [];
  S.ecouteurs.splice(0).forEach((f) => f());
  S.actif = false;
  tache = null;
  propos = null;
}

// ---- Envoi par paquets ----
let enCours = false;
export async function envoyer() {
  if (enCours || !S.uid || !S.accord) return;
  if (S.actif) {
    const e = S.evenements.splice(0), t = S.taches.splice(0), p = S.propositions.splice(0);
    for (const paquet of decouperPaquets(e, t, p)) fileJournal.ajouter(S.uid, { id: identifiant(), ...paquet });
  }
  const file = fileJournal.lire(S.uid);
  if (!file.length || navigator.onLine === false) return;
  enCours = true;
  try {
    const a = await acces();
    for (const paquet of file) {
      const r = await a.usageEnvoyer(paquet);
      if (r && r.ok) fileJournal.retirer(S.uid, paquet.id);
      else if (r && (r.erreur === "hors_ligne" || r.erreur === "base" || r.erreur === "indisponible" || r.erreur === "trop_de_paquets")) break; // hors ligne ou panne : le reste attend la minute suivante
      else {
        // Refus de la base (pas d'accord ou pause décidés ailleurs, code inconnu, date hors bornes, paquet trop gros) : un paquet refusé n'est jamais rejoué.
        fileJournal.retirer(S.uid, paquet.id);
        if (r && r.refuse) await relire();
      }
    }
  } finally {
    enCours = false;
  }
}

// ---- Le dehors : l'écran « Ce que l'outil note » et la porte ----
async function relire() {
  const a = await acces();
  const r = await a.usageEtat();
  if (!r || r.erreur) return null;
  S.accord = r;
  accordLocal.ecrire(S.uid, r);
  const doit = !!r.accepte_le && !r.pause_depuis;
  if (doit && !S.actif) {
    S.actif = true;
    mettreEnPlace();
  } else if (!doit && S.actif) {
    S.evenements.length = 0;
    S.taches.length = 0;
    S.propositions.length = 0;
    arreter();
  }
  return r;
}
export const etatAccord = () => S.accord;
export const lignesRecentes = () => S.lignes.slice();
export async function demarrer() {
  if (!etat.session || S.uid === etat.session.id) return;
  S.uid = etat.session.id;
  // La copie de l'appareil dit tout de suite s'il faut écouter ; la base corrige juste après.
  const local = accordLocal.lire(S.uid);
  if (local && local.accepte && !local.pause) {
    S.accord = { accepte_le: "?", pause_depuis: null };
    S.actif = true;
    mettreEnPlace();
  }
  await relire();
  // Une pause demandée hors connexion n'a pas pu partir : elle repart maintenant, avant tout envoi.
  if (local && local.pause && S.accord && S.accord.accepte_le && !S.accord.pause_depuis) await pause(true);
  envoyer();
}
const init = () => {
  if (!S.uid && etat.session) S.uid = etat.session.id;
};
export async function accepter() {
  init();
  const a = await acces();
  const r = await a.usageAccepter();
  if (r && r.erreur) return r;
  return relire();
}
// La pause arrête tout de suite : ce qui n'était pas parti est jeté, jamais envoyé après coup.
export async function pause(enPause) {
  init();
  if (enPause) {
    S.evenements.length = 0;
    S.taches.length = 0;
    S.propositions.length = 0;
    fileJournal.vider(S.uid);
    arreter();
  }
  const a = await acces();
  const r = await a.usagePause(enPause);
  if (r && r.erreur) {
    // La base n'a pas répondu : la pause tient quand même sur cet appareil (rien n'est noté) et repart au prochain chargement.
    if (enPause) accordLocal.ecrire(S.uid, { accepte_le: "?", pause_depuis: "local" });
    return r;
  }
  return relire();
}
export async function effacer() {
  init();
  S.evenements.length = 0;
  S.taches.length = 0;
  S.propositions.length = 0;
  S.lignes.length = 0;
  fileJournal.vider(S.uid);
  const a = await acces();
  const r = await a.usageEffacer();
  await relire();
  return r;
}
// Éteindre : l'accord est retiré et tout ce qui a été noté est effacé (chez l'éditeur aussi).
export async function retirer() {
  init();
  S.evenements.length = 0;
  S.taches.length = 0;
  S.propositions.length = 0;
  S.lignes.length = 0;
  fileJournal.vider(S.uid);
  arreter();
  const a = await acces();
  const r = await a.usageRetirer();
  if (r && r.erreur) return r;
  return relire();
}
export async function aLaDeconnexion() {
  // Rien de ce qui n'est pas parti n'est gardé : le compte suivant sur cet appareil ne le verrait pas, mais il ne le recevrait pas non plus.
  S.evenements.length = 0;
  S.taches.length = 0;
  S.propositions.length = 0;
  S.lignes.length = 0;
  arreter();
  if (S.uid) accordLocal.ecrire(S.uid, null);
  S.uid = null;
  S.accord = null;
}
