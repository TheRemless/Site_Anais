
// Petits outils d'interface partagés par les écrans.
import { tr } from "./i18n.mjs";
import { confirmation } from "./confirmation.mjs";
import { etatClavier, ouvreClavier, aChange, lireBrouillon, ecrireBrouillon, SAISIES } from "./mobile-calc.mjs";
import { sortie, finDuMouvement, enCours, boutonQuiEcrit, horsAttente, habillerFichier, majInertie, surEnregistrementLong } from "./mouvement.mjs";
import { fermeturesAuRetour, pasSuivant, PAS_MAX, entreeAjoutee, posApresChangementDAdresse, adresseApresDeplacement, entreePourOuverture, entreeApresFermeture, entreeAuDemarrage, fermeturesAuChangementDEcran } from "./fenetres-historique-calc.mjs";

export function h(tag, attrs, ...enfants) {
  const el = document.createElement(tag);
  let valeur;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), avecAttente(el, k, v));
    else if (k === "class") el.className = v;
    else if (k === "value") valeur = v;
    else if (k === "checked" || k === "disabled" || k === "selected") el[k] = true;
    else el.setAttribute(k, v === true ? "" : v);
  }
  ajouter(el, enfants);
  // La valeur d'un select se pose après ses options.
  if (valeur !== undefined) el.value = valeur;
  return el;
}

// Un bouton qui écrit montre l'état « en cours » sans que son écran ait à le demander (MV-05) : son gestionnaire de clic rend une
// promesse (écriture, envoi), ou c'est le bouton d'envoi d'un formulaire dont l'envoi rend une promesse. Choix du bouton dans
// boutonQuiEcrit (mouvement.mjs). La promesse est rendue telle quelle : une erreur non traitée reste signalée comme avant.
export { enCours };
surEnregistrementLong(() => toast(tr("L'enregistrement prend plus d'une minute. Il continue : gardez cette page ouverte.")));
function avecAttente(el, k, v) {
  if (k === "onclick" && el.tagName === "BUTTON")
    return function (e) {
      const r = v.call(this, e);
      if (r && typeof r.then === "function" && boutonQuiEcrit(el)) enCours(el, r);
      return r;
    };
  if (k === "onsubmit" && el.tagName === "FORM")
    return function (e) {
      const r = v.call(this, e);
      if (r && typeof r.then === "function") {
        const b = (e && e.submitter) || el.querySelector("[type=submit], button:not([type])");
        if (b && !horsAttente(b)) enCours(b, r);
      }
      return r;
    };
  return v;
}

export function ajouter(parent, enfants) {
  for (const e of enfants.flat(Infinity)) {
    if (e === null || e === undefined || e === false) continue;
    parent.append(e instanceof Node ? e : document.createTextNode(String(e)));
  }
}

export function vider(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// Champ de formulaire avec libellé visible.
export function champ(libelle, controle, aide) {
  const id = controle.id || `c${Math.random().toString(36).slice(2, 8)}`;
  controle.id = id;
  return h("div", { class: "champ" }, h("label", { for: id }, libelle), controle, aide ? h("p", { class: "aide" }, aide) : null);
}

// Messages passagers (MV-03). Une réussite s'efface seule après 3 s, un message avec action (« Annuler » après une suppression) après
// 6 s ; une ERREUR reste jusqu'à ce qu'on la ferme (bouton « Fermer »), annoncée en role="alert". Le décompte s'arrête tant que la
// souris est sur le message ou que le focus y est. Entrée et sortie en fondu court (jetons de app.css), pile dans l'ordre d'arrivée,
// quatre messages au plus : le plus ancien qui n'est pas une erreur part en premier ; trois erreurs au plus.
const DUREE_REUSSITE = 3000;
const DUREE_ACTION = 6000;
const PILE_MAX = 4;
export function toast(message, erreur = false, { action = null, faire = null } = {}) {
  let zone = document.getElementById("toasts");
  if (!zone) {
    zone = h("div", { id: "toasts", "aria-live": "polite" });
    document.body.append(zone);
  }
  let reste = erreur ? Infinity : action && faire ? DUREE_ACTION : DUREE_REUSSITE;
  let minuterie = null;
  let depuis = 0;
  const partir = () => {
    clearTimeout(minuterie);
    if (t.classList.contains("sort")) return;
    t.classList.add("sort");
    finDuMouvement(t).then(() => t.remove());
  };
  const lancer = () => {
    if (!Number.isFinite(reste) || minuterie || t.classList.contains("sort")) return;
    depuis = performance.now();
    minuterie = setTimeout(partir, reste);
  };
  const suspendre = () => {
    if (!minuterie) return;
    clearTimeout(minuterie);
    minuterie = null;
    reste = Math.max(1000, reste - (performance.now() - depuis));
  };
  const bouton = action && faire ? h("button", { class: "toast-action", type: "button", onclick: () => (partir(), faire()) }, action) : null;
  const fermer = erreur ? h("button", { class: "toast-fermer", type: "button", onclick: partir, "aria-label": tr("Fermer"), title: tr("Fermer") }, icone("fermer", 18)) : null;
  const t = h("div", { class: ["toast", erreur && "erreur", (bouton || fermer) && "avec-action"].filter(Boolean).join(" "), role: erreur ? "alert" : "status" }, bouton || fermer ? h("span", null, message) : message, bouton, fermer);
  t.addEventListener("mouseenter", suspendre);
  t.addEventListener("mouseleave", () => !t.contains(document.activeElement) && lancer());
  t.addEventListener("focusin", suspendre);
  t.addEventListener("focusout", (e) => !t.contains(e.relatedTarget) && !t.matches(":hover") && lancer());
  zone.append(t);
  const presents = [...zone.children].filter((x) => x.classList.contains("toast") && !x.classList.contains("sort"));
  for (const ancien of presents.filter((x) => !x.classList.contains("erreur")).slice(0, Math.max(0, presents.length - PILE_MAX))) ancien.dispatchEvent(new Event("toast-partir"));
  // Les erreurs restent jusqu'à fermeture, trois au plus : la plus ancienne part quand une quatrième arrive.
  const erreurs = presents.filter((x) => x.classList.contains("erreur"));
  for (const ancienne of erreurs.slice(0, Math.max(0, erreurs.length - 3))) ancienne.dispatchEvent(new Event("toast-partir"));
  t.addEventListener("toast-partir", partir);
  lancer();
}

// ---- Clavier et viewport visuel ----------------------------------------------------------------------------------
// Sur iPhone le clavier ne redimensionne pas la page : il recouvre le bas. On mesure ce qu'il prend (--clavier) et la
// hauteur réellement visible (--vv) pour que les feuilles et les barres d'action restent au-dessus de lui.
function suivreClavier() {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  if (!vv) return;
  const racine = document.documentElement;
  // Deux mesures (26.11.2026) : la hauteur du clavier, stable tant qu'il est ouvert, décide de la classe `clavier` (barre d'onglets cachée) ;
  // --clavier, la distance au bas visible, place seulement les barres fixées ou collées en bas. Rien de ce qui change la hauteur de la page
  // ne dépend du décalage d'iOS : sinon la page change de hauteur, iOS redécale, et ainsi de suite (écran qui saute, nouvelle discussion).
  // Calcul dans mobile-calc.mjs (etatClavier) : écran tactile et champ actif seulement, une hauteur de référence par largeur.
  const tactile = () => (navigator.maxTouchPoints || 0) > 0 || matchMedia("(any-pointer: coarse)").matches;
  let references = new Map();
  // Fenêtre aussi large que l'écran, en portrait comme en paysage (iOS donne les côtés de l'écran sans tenir compte de la rotation).
  const pleineLargeur = () => [screen.width, screen.height].some((cote) => Math.abs(window.innerWidth - cote) <= 1);
  // Appliqué tout de suite à chaque événement (contre-relecture de la PR 355) : attendre l'image suivante décalait les barres d'une image.
  // Le calcul est léger (quelques lectures du viewport, trois variables), un événement de trop ne coûte rien.
  const maj = () => {
    const e = etatClavier({ largeur: window.innerWidth, innerHeight: window.innerHeight, vv, references, tactile: tactile(), saisie: ouvreClavier(document.activeElement), telephone: Math.min(screen.width, screen.height) < 600, pleineLargeur: pleineLargeur() });
    references = e.references;
    racine.style.setProperty("--clavier", `${e.bas}px`);
    racine.style.setProperty("--vv", `${Math.round(vv.height)}px`);
    // Le haut de la partie visible : iOS décale la vue pour montrer le champ, les en-têtes collés s'y accrochent (position seulement).
    racine.style.setProperty("--haut-visible", `${e.haut}px`);
    racine.classList.toggle("clavier", e.clavier > 0);
  };
  vv.addEventListener("resize", maj);
  vv.addEventListener("scroll", maj);
  window.addEventListener("resize", maj);
  window.addEventListener("orientationchange", maj);
  // Le focus décide aussi : un champ quitté éteint la mesure, un champ touché l'allume.
  document.addEventListener("focusin", maj);
  document.addEventListener("focusout", () => setTimeout(maj, 0));
  maj();
}
suivreClavier();

// ---- Fenêtres ---------------------------------------------------------------------------------------------------
// Fenêtre modale. Renvoie une fonction de fermeture, qui ferme toujours tout de suite (après un enregistrement par exemple).
// Fermer par la croix, Échap, le fond ou un glissement vers le bas demande confirmation quand la saisie a été modifiée.
// Sur téléphone la fenêtre est une feuille ancrée en bas : poignée, croix de 44 px, un seul défilement, zone sûre.
// Options : `large` (fenêtre plus large sur ordinateur), `feuille` (conservé : toutes les fenêtres sont des feuilles sous 720 px),
// `protege: false` pour fermer sans confirmation, `brouillon: "clé"` pour garder la saisie d'une fenêtre fermée par erreur
// (rendue à la réouverture dans la même session), `ferme` appelée une fois la fenêtre fermée.
let ouvertes = 0;
const SEUIL_DISTANCE = 96;
const SEUIL_VITESSE = 0.5;
const COUP_MIN = 24;
const clesBrouillon = (cle) => `gestion-brouillon:${cle}`;
// À la déconnexion : un brouillon peut porter des montants confidentiels, il ne reste pas pour la personne suivante sur cet appareil.
export function purgerBrouillons() {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith("gestion-brouillon:")) sessionStorage.removeItem(k);
  } catch {}
}
// ---- Fenêtres et historique (règles dans fenetres-historique-calc.mjs) -------------------------------------------
// Le retour arrière ferme la fenêtre du dessus sans quitter l'écran ; un changement d'écran ferme les fenêtres de l'écran quitté.
// Avant (preview groupée, PR 365) : la feuille restait affichée par-dessus l'écran suivant.
const pileFenetres = [];
let numeroFenetre = 0;
let rangHist = Date.now();
let avalerHashchange = false;
let pasEnCours = null;
// Sans navigateur (tests node qui importent ce module) : ni historique ni écouteurs.
const navigateur = typeof window !== "undefined" && typeof history !== "undefined";
const etatHist = () => (navigateur && history.state) || {};
const ouvertesHist = () => pileFenetres.map((f) => f.n);
const remplacerNatif = navigateur ? history.replaceState.bind(history) : () => {};
const ajouterNatif = navigateur ? history.pushState.bind(history) : () => {};
let etatVu = etatHist();
let adresseVue = navigateur ? location.href : "";
let longueurVue = navigateur ? history.length : 0;
let deplacementEnCours = false;
const marquerVu = () => ((etatVu = etatHist()), (adresseVue = location.href), (longueurVue = history.length));
if (navigateur) {
  // Un écran réécrit son adresse (filtre, Assistant #/agent/nouvelle puis #/agent/<id>) pendant qu'une fenêtre est ouverte : ses
  // fenêtres suivent, un hashchange simulé (rafraîchir) ne les ferme pas. app.mjs enveloppe ensuite replaceState (numéro d'entrée).
  history.replaceState = (etat, titre, url) => {
    const avant = location.hash;
    // Un état vide (store-supabase.mjs, réécritures d'adresse) garde celui de l'entrée : sa position et son étiquette ne se perdent pas.
    remplacerNatif(etat ?? history.state, titre, url);
    if (location.hash !== avant) for (const f of pileFenetres) if (f.hash === avant) f.hash = location.hash;
    marquerVu();
  };
  // Toute entrée ajoutée (visionneuse comprise) prend un rang croissant : le sens d'un déplacement se lit toujours.
  history.pushState = (etat, titre, url) => (ajouterNatif(entreeAjoutee(etat, ++rangHist, etatHist()), titre, url), marquerVu());
  // Rechargement avec une fenêtre ouverte (mise à jour automatique) : son entrée devient un fantôme, un seul retour quitte l'écran.
  // Lancement (app installée, lien, nouvel onglet) : l'entrée est la position 0 de Gestion, aucun pas automatique ne repart en arrière
  // d'ici. Un rechargement garde les positions déjà posées.
  const lancement = (performance.getEntriesByType?.("navigation")[0] || {}).type === "navigate";
  const depart = entreeAuDemarrage(history.state, lancement);
  if (depart) (remplacerNatif(depart, ""), marquerVu());
}
const etiquetteEcran = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
function entrerHistorique(n) {
  try {
    const { etiquetterEcran, remplacer, etat } = entreePourOuverture(etatHist(), n, ouvertesHist(), ++rangHist, etiquetteEcran(), photoOuverte());
    if (etiquetterEcran && !remplacer) remplacerNatif({ ...etatHist(), ecran: etat.ecran }, "");
    if (remplacer) remplacerNatif(etat, "");
    else ajouterNatif(etat, "");
    marquerVu();
    return etat.ecran;
  } catch {
    return null; // historique refusé (rare) : Fermer, Échap et le glissement suffisent
  }
}
// Fermée autrement que par le retour : l'entrée de la fenêtre devient un fantôme, sans history.back() (qui se mêlait aux navigations).
function sortirHistorique(n) {
  try {
    const e = entreeApresFermeture(etatHist(), n);
    if (e) (remplacerNatif(e, ""), marquerVu());
  } catch {
    // idem
  }
}
const fenetreNumero = (n) => pileFenetres.find((x) => x.n === n);
const photoOuverte = () => Boolean(document.querySelector(".modal-fond.visionneuse"));
if (navigateur) {
  window.addEventListener("popstate", (e) => {
    const quitte = etatVu;
    // Chrome et Safari envoient aussi popstate pour un lien (location.hash) ou un location.replace : l'entrée neuve, à l'état vide,
    // reçoit ici sa position. Un vrai retour ou Avancer arrive toujours sur une entrée qui a un état (app.mjs y pose gestionEntree).
    const neuve = e.state === null || e.state === undefined;
    if (neuve) {
      const pos = posApresChangementDAdresse(etatVu, longueurVue, history.length);
      if (pos !== undefined) remplacerNatif({ pos }, "");
    }
    const atteint = etatHist();
    // Pas automatique en cours (fantôme traversé) : son sens est gardé ; toute autre issue l'arrête.
    const suite = pasEnCours && Date.now() - pasEnCours.le < 1000 ? pasEnCours : null;
    pasEnCours = null;
    // Un hashchange qui suit un déplacement dans l'historique : l'entrée atteinte a déjà sa position.
    deplacementEnCours = !neuve && location.hash !== new URL(adresseVue || location.href).hash;
    const adresse = adresseApresDeplacement(quitte, atteint, adresseVue, location.href);
    if (adresse !== location.href) {
      // Même écran : l'adresse réécrite par un filtre reste ; le hashchange qui suit n'est pas un changement d'écran.
      if (new URL(adresse).hash !== location.hash) avalerHashchange = true;
      remplacerNatif(history.state, "", adresse);
    }
    marquerVu();
    const { quitter, fermer, demander } = fermeturesAuRetour(pileFenetres.map((f) => ({ n: f.n, ecran: f.ecran, modifie: f.modifie() })), atteint);
    for (const n of quitter) fenetreNumero(n)?.quitterEcran();
    for (const n of fermer) fenetreNumero(n)?.fermer();
    if (demander) {
      const f = fenetreNumero(demander);
      // La feuille reprend une entrée avant la confirmation : le retour suivant ne ferme que la confirmation (« Continuer la saisie »).
      if (f) (entrerHistorique(f.n), f.demander());
      return;
    }
    if (quitter.length || fermer.length) return;
    // Rien n'a changé à l'écran (fantôme d'une fenêtre fermée) : un pas de plus, dans le sens du premier déplacement.
    const pas = pasSuivant(quitte, atteint, ouvertesHist(), suite && suite.sens, photoOuverte());
    const fait = suite ? suite.fait + 1 : 1;
    pasEnCours = pas && fait <= PAS_MAX ? { sens: pas, fait, le: Date.now() } : null;
    if (!pasEnCours) return;
    if (pas === "retour") history.back();
    else history.forward();
  });
  // Avant le routeur (ui.mjs est chargé avant app.mjs).
  window.addEventListener("hashchange", (e) => {
    if (avalerHashchange && e.newURL) {
      avalerHashchange = false;
      deplacementEnCours = false;
      e.stopImmediatePropagation();
      return;
    }
    // Lien ou location.replace (Réglages non enregistrés) : l'entrée reçoit sa position, même remplacée par un état vide.
    if (e.newURL && !deplacementEnCours) {
      const pos = posApresChangementDAdresse(etatVu, longueurVue, history.length);
      const courant = etatHist();
      if (courant.pos !== pos) {
        const neuf = { ...courant };
        if (pos === undefined) delete neuf.pos;
        else neuf.pos = pos;
        remplacerNatif(neuf, "");
      }
    }
    deplacementEnCours = false;
    marquerVu();
    if (!e.newURL) return; // hashchange simulé (rafraîchir l'écran) : on reste sur le même écran
    for (const n of fermeturesAuChangementDEcran(pileFenetres, location.hash)) fenetreNumero(n)?.quitterEcran();
  });
}

const valeurDe = (c) => (c.type === "checkbox" || c.type === "radio" ? (c.checked ? "1" : "0") : c.value);
// `data-sans-garde` : un champ d'essai (« Vérifier un prix ») qui ne s'enregistre pas, et dont la saisie n'est pas à protéger.
const CHAMPS = "input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=file]):not([type=search]):not([data-sans-garde]), textarea, select";
// `cache` : la fenêtre travaille sans se montrer (une carte de l'agent validée d'un geste passe par la fiche de création sans l'afficher).
// `plein` (26.11.2026) : sur téléphone, une feuille plein écran au-dessus du clavier ; le contenu gère lui-même ce qui défile (une liste
// longue qui défile seule sous une recherche fixe, comme l'ajout d'un service). Sur ordinateur, une grande fenêtre de hauteur fixe.

// Téléphone : remonte la page de ce qu'il faut pour qu'un champ passe au-dessus de la barre d'action collante et de la barre du bas (constat du
// 06.12.2026, fiche de l'agence). La partie visible est celle du viewport visuel (clavier de l'iPhone ouvert : décalée de offsetTop). Sans barre fixe
// (ordinateur), seul le bas de l'écran compte. Ne fait rien pour un champ déjà visible ou dont le haut est hors de l'écran.
export function auDessusDesBarres(champ) {
  if (!champ || !champ.getBoundingClientRect) return;
  const vv = window.visualViewport;
  const barres = [...document.querySelectorAll(".barre-action, .barre-onglets")].filter((n) => n.getClientRects().length && getComputedStyle(n).position === "fixed");
  const haut = vv ? vv.offsetTop : 0;
  const bas = Math.min(vv ? vv.offsetTop + vv.height : innerHeight, ...barres.map((n) => n.getBoundingClientRect().top));
  const r = champ.getBoundingClientRect();
  if (r.bottom > bas - 8 && r.top > haut) window.scrollBy({ top: Math.min(r.bottom - bas + 16, r.top - haut - 8), behavior: "instant" });
}

// `classe` (06.12.2026) : une classe de plus sur la fenêtre et « <classe>-fond » sur son fond (la feuille Dire, dire.mjs, se place autrement).
export function modal(titre, contenu, { large = false, feuille = false, plein = false, protege = true, brouillon = null, ferme: apres = null, cache = false, retenue = null, classe = "" } = {}) {
  const precedent = document.activeElement;
  let close = false;
  let touche = false;
  let confirmation = false;
  let placeDansPile = null;
  const champs = () => [...corps.querySelectorAll(CHAMPS)];
  let depart = [];
  const fermer = (garder = false) => {
    if (close) return;
    close = true;
    if (brouillon && !garder) effacer();
    // Sortie plus courte que l'entrée (MV-01) ; la fenêtre cesse tout de suite de compter, le fond redevient actif avant le focus.
    sortie(fond);
    const i = pileFenetres.indexOf(placeDansPile);
    if (i >= 0) (pileFenetres.splice(i, 1), sortirHistorique(placeDansPile.n));
    document.removeEventListener("keydown", surTouche);
    ouvertes = Math.max(0, ouvertes - 1);
    if (!ouvertes) document.documentElement.classList.remove("modal-ouverte");
    majInertie();
    if (precedent && precedent.focus && document.contains(precedent)) precedent.focus();
    if (apres) apres();
  };
  // `retenue` : la fenêtre sait elle-même qu'elle a quelque chose à perdre. `attend()` le dit, `demander()` pose sa question et rend vrai
  // quand la fermeture peut se faire.
  const retient = () => !!retenue && retenue.attend();
  const modifie = () => retient() || (protege && touche && aChange(depart, champs().map(valeurDe)));
  const effacer = () => {
    try {
      sessionStorage.removeItem(clesBrouillon(brouillon));
    } catch {
      // stockage refusé : pas de brouillon, rien d'autre à faire
    }
  };
  const garderBrouillon = () => {
    if (!brouillon) return;
    try {
      sessionStorage.setItem(clesBrouillon(brouillon), ecrireBrouillon(champs().map(valeurDe)));
    } catch {
      // idem
    }
  };
  // Fermeture voulue par la personne : on vérifie qu'il n'y a pas de saisie à perdre.
  const demanderFermeture = async () => {
    if (close || confirmation) return;
    if (!modifie()) return fermer();
    confirmation = true;
    if (retient()) {
      let libre = false;
      try {
        libre = await retenue.demander();
      } finally {
        // Même si la réponse échoue, la croix doit rester utilisable.
        confirmation = false;
      }
      if (libre) fermer();
      return;
    }
    const ok = await confirmer(tr("Vous avez commencé à remplir cette fenêtre. Fermer sans enregistrer ?"), tr("Fermer sans enregistrer"), true, tr("Continuer la saisie"));
    confirmation = false;
    if (!ok) return;
    garderBrouillon();
    fermer(true);
  };
  const surTouche = (e) => {
    if (e.key !== "Escape") return;
    const fonds = document.querySelectorAll(".modal-fond");
    if (fonds[fonds.length - 1] !== fond) return;
    e.preventDefault();
    demanderFermeture();
  };
  // Glissement de la poignée vers le bas (MV-02) : la feuille suit le doigt. Elle se ferme au lâcher si elle est descendue de 96 px au
  // moins (SEUIL_DISTANCE), ou d'un coup sec : vitesse de 0,5 px/ms au moins sur les 100 dernières ms (SEUIL_VITESSE), après 24 px
  // (COUP_MIN, pour qu'un tapotement ne ferme pas). La sortie part de la position du doigt. Sinon la feuille remonte avec le ressort
  // léger (--courbe-ressort, classe `relache`). Avec une saisie à protéger, elle remonte puis la confirmation s'ouvre.
  const poignee = h("div", { class: "modal-poignee", "aria-hidden": "true" }, h("span"));
  let y0 = null;
  let dy = 0;
  let traces = [];
  poignee.addEventListener("pointerdown", (e) => {
    y0 = e.clientY;
    dy = 0;
    traces = [{ y: e.clientY, t: e.timeStamp }];
    try {
      poignee.setPointerCapture(e.pointerId);
    } catch {
      // pointeur déjà relâché : le glissement suit quand même les événements de la poignée
    }
    boite.classList.remove("relache");
    boite.style.transition = "none";
    boite.style.animation = "none";
  });
  poignee.addEventListener("pointermove", (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    traces.push({ y: e.clientY, t: e.timeStamp });
    while (traces.length > 2 && e.timeStamp - traces[0].t > 100) traces.shift();
    boite.style.transform = `translateY(${dy}px)`;
  });
  const lacher = () => {
    if (y0 === null) return;
    y0 = null;
    const a = traces[0];
    const z = traces[traces.length - 1];
    const vitesse = z && a && z.t > a.t ? (z.y - a.y) / (z.t - a.t) : 0;
    const ferme = dy >= SEUIL_DISTANCE || (vitesse >= SEUIL_VITESSE && dy >= COUP_MIN);
    boite.style.transition = "";
    if (ferme && !modifie()) return fermer();
    if (dy > 0) {
      boite.classList.add("relache");
      boite.style.transform = "";
      finDuMouvement(boite).then(() => boite.classList.remove("relache"));
    } else boite.style.transform = "";
    if (ferme) demanderFermeture();
  };
  poignee.addEventListener("pointerup", lacher);
  poignee.addEventListener("pointercancel", lacher);
  const corps = h("div", { class: "modal-defile" }, contenu);
  const boite = h(
    "div",
    { class: ["modal", large && "large", feuille && "feuille", plein && "plein", classe].filter(Boolean).join(" "), role: "dialog", "aria-modal": "true", "aria-label": titre },
    poignee,
    h("div", { class: "modal-tete" }, h("h2", null, titre), h("button", { class: "bouton-icone lien", type: "button", onclick: demanderFermeture, "aria-label": tr("Fermer"), title: tr("Fermer") }, icone("fermer", 20))),
    corps
  );
  const fond = h("div", { class: ["modal-fond", classe && `${classe}-fond`].filter(Boolean).join(" "), onmousedown: (e) => e.target === fond && demanderFermeture() }, boite);
  if (cache) fond.hidden = true;
  document.body.append(fond);
  if (!cache) document.documentElement.classList.add("modal-ouverte");
  ouvertes++;
  document.addEventListener("keydown", surTouche);
  // Ce que la personne a modifié elle-même : un champ rempli par le code à l'ouverture n'est pas une saisie à protéger.
  depart = champs().map(valeurDe);
  const marquer = (e) => {
    if ((e.isTrusted || e.choixPersonne) && e.target.matches && e.target.matches(CHAMPS)) touche = true;
  };
  boite.addEventListener("input", marquer);
  boite.addEventListener("change", marquer);
  // Reprise d'un brouillon : « valeur-posee » prévient ce qui lit le champ (le montant compris), sans passer pour une frappe.
  const poser = (valeurs) =>
    champs().forEach((c, i) => {
      if (c.type === "checkbox" || c.type === "radio") c.checked = valeurs[i] === "1";
      else (c.value = valeurs[i]), c.dispatchEvent(new Event("valeur-posee"));
    });
  if (brouillon) {
    let brut = null;
    try {
      brut = sessionStorage.getItem(clesBrouillon(brouillon));
    } catch {
      // pas de brouillon
    }
    const valeurs = brut ? lireBrouillon(brut, depart.length) : null;
    if (valeurs) {
      poser(valeurs);
      touche = true;
      const note = h(
        "p",
        { class: "brouillon-note", role: "status" },
        tr("Votre saisie précédente a été reprise."),
        h("button", { class: "lien", type: "button", onclick: () => (poser(depart), effacer(), (touche = false), note.remove()) }, tr("Repartir de zéro"))
      );
      corps.prepend(note);
    }
  }
  if (cache) return fermer;
  // Une entrée d'historique par fenêtre : le retour arrière la ferme (avec confirmation si une saisie est en cours) ; un changement
  // d'écran la ferme en gardant la saisie en brouillon quand la fenêtre en a un.
  const n = ++numeroFenetre;
  const ecran = entrerHistorique(n);
  placeDansPile = { n, ecran, hash: location.hash, modifie, demander: demanderFermeture, fermer: () => fermer(), quitterEcran: () => (modifie() ? (garderBrouillon(), fermer(true)) : fermer()) };
  pileFenetres.push(placeDansPile);
  // Au doigt, ouvrir le clavier tout de suite cacherait la feuille : on ne met le focus que sur un bouton, sauf champ marqué data-autofocus.
  const tactile = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const premier = tactile ? boite.querySelector("[data-autofocus], button.principal") : boite.querySelector("[data-autofocus], input:not([type=hidden]), select, textarea, button.principal");
  if (premier) premier.focus();
  else (boite.setAttribute("tabindex", "-1"), boite.focus({ preventScroll: true }));
  return fermer;
}

// `annuler` : texte du bouton qui garde la fenêtre ouverte (« Annuler » par défaut).
export function confirmer(message, libelle = tr("Confirmer"), danger = false, annuler = tr("Annuler")) {
  return confirmation(({ fin, annuler: non }) =>
    modal(
      tr("Confirmation"),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, message),
        h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "secondaire", onclick: () => fin(false) }, annuler),
          h("button", { type: "button", class: danger ? "danger" : "principal", onclick: () => fin(true) }, libelle)
        )
      ),
      { protege: false, ferme: non }
    )
  );
}

// ---- Champs adaptés au téléphone ----------------------------------------------------------------------------------
// Pose le bon clavier et la bonne saisie automatique : saisie(h("input", …), "tel" | "email" | "montant" | "entier" | "date" | "recherche" | "nom" | "adresse").
// Le texte fait au moins 16 px (règle globale), sinon iOS zoomerait au focus.
export function saisie(controle, sens = "texte") {
  const r = SAISIES[sens] || SAISIES.texte;
  for (const [k, v] of Object.entries(r)) if (!controle.hasAttribute(k)) controle.setAttribute(k, v);
  return controle;
}

// Erreur sous un champ : message lié au champ (aria-describedby), champ marqué invalide, annoncée aux lecteurs d'écran.
// `erreurChamp(champEl, null)` efface. Renvoie le champ, pour enchaîner.
export function erreurChamp(controle, message) {
  const id = `${controle.id || (controle.id = `c${Math.random().toString(36).slice(2, 8)}`)}-erreur`;
  const ancien = document.getElementById(id);
  if (ancien) ancien.remove();
  if (!message) {
    controle.removeAttribute("aria-invalid");
    controle.removeAttribute("aria-describedby");
    return controle;
  }
  controle.setAttribute("aria-invalid", "true");
  controle.setAttribute("aria-describedby", id);
  const p = h("p", { id, class: "erreur-champ", role: "alert" }, message);
  const zone = controle.closest(".champ") || controle.parentElement;
  zone.append(p);
  return controle;
}

// Met le focus sur le premier champ invalide d'un formulaire et le fait défiler à l'écran. Renvoie ce champ (ou null).
export function focusPremiereErreur(racine) {
  const c = racine.querySelector('[aria-invalid="true"]');
  if (!c) return null;
  c.focus({ preventScroll: true });
  c.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return c;
}

// ---- Suivre la largeur de la fenêtre ------------------------------------------------------------------------------
// Un morceau d'écran à redessiner quand la largeur passe un seuil (rotation, fenêtre élargie). Une seule écoute par seuil pour tout l'outil, et une
// référence faible vers le morceau : écouté un par un, chaque écran quitté restait en mémoire jusqu'à la rotation suivante (Réglages et
// Administration gardaient 4 000 éléments par visite, mesuré le 02.12.2026). Un morceau sorti de la page n'est plus suivi.
const seuils = new Map();
const suites = new WeakMap();
export function suivreLargeur(requete, noeud, maj) {
  let suivis = seuils.get(requete);
  if (!suivis) {
    seuils.set(requete, (suivis = new Set()));
    const deCeSeuil = suivis;
    window.matchMedia(requete).addEventListener("change", () => {
      for (const ref of [...deCeSeuil]) {
        const n = ref.deref();
        if (n && n.isConnected) (suites.get(n) || []).forEach((x) => x.requete === requete && x.maj());
        else deCeSeuil.delete(ref);
      }
    });
  }
  for (const ref of suivis) if (!ref.deref()) suivis.delete(ref);
  const deja = suites.get(noeud) || [];
  if (!deja.some((x) => x.requete === requete)) suivis.add(new WeakRef(noeud));
  suites.set(noeud, [...deja, { requete, maj }]);
}

// ---- Barre d'action collante ------------------------------------------------------------------------------------
// Enregistrer, Annuler : toujours visible en bas d'un écran de saisie. Au téléphone elle est fixée au-dessus de la barre d'onglets,
// et quand le clavier s'ouvre elle monte juste au-dessus de lui (la barre d'onglets se cache). Un espace est réservé à la fin
// du contenu pour que le dernier champ ne passe jamais dessous. Sur ordinateur elle colle en bas de la zone de contenu.
// Dernier argument `{ seulementMobile: true }` : la barre ne se montre que sous 720 px (classe `seulement-mobile`) et `a-barre-action`
// (qui remonte les toasts) ne se pose qu'à cette largeur ; elle suit la rotation (relecture de la PR #360, iPad en portrait).
export function barreAction(...enfants) {
  const dernier = enfants[enfants.length - 1];
  const options = dernier && !(dernier instanceof Node) && typeof dernier === "object" && !Array.isArray(dernier) ? enfants.pop() : {};
  if (options.seulementMobile) {
    const etroit = window.matchMedia("(max-width: 719px)");
    const groupe = h("div", { class: "barre-action-groupe seulement-mobile" }, h("div", { class: "barre-action", role: "group", "aria-label": tr("Actions") }, enfants), h("div", { class: "barre-action-espace", "aria-hidden": "true" }));
    const poser = () => document.documentElement.classList.toggle("a-barre-action", etroit.matches);
    // Écran quitté (app.mjs retire déjà la classe à la navigation) : on cesse d'écouter sans toucher à la classe.
    suivreLargeur("(max-width: 719px)", groupe, poser);
    poser();
    return groupe;
  }
  document.documentElement.classList.add("a-barre-action");
  return h("div", { class: "barre-action-groupe" }, h("div", { class: "barre-action", role: "group", "aria-label": tr("Actions") }, enfants), h("div", { class: "barre-action-espace", "aria-hidden": "true" }));
}

// ---- Squelette de chargement ------------------------------------------------------------------------------------
// Des lignes grises à la place du contenu : pas de saut de mise en page à l'arrivée des données, et rien qui tourne.
export function squelette(lignes = 4, { cartes = true } = {}) {
  const ligne = (i) => h("div", { class: cartes ? "squelette-carte" : "squelette-ligne", style: `--l: ${[78, 62, 88, 70][i % 4]}%` }, h("span"), h("span"));
  return h("div", { class: "squelette", role: "status", "aria-label": tr("Chargement…"), "aria-busy": "true" }, Array.from({ length: lignes }, (_, i) => ligne(i)));
}

// ---- Puces de filtre ----------------------------------------------------------------------------------------------
// Rangée défilante de choix exclusifs (comme « En cours / Soldés / Annulés »). `options` : [{ valeur, libelle, nombre? }].
// Renvoie { noeud, definir(valeur) }. Chaque puce a une zone de 44 px de haut ; la puce choisie reste visible dans la rangée.
export function puces({ options, valeur, onchange, libelle }) {
  let courant = valeur;
  const boutons = new Map();
  const liste = h("div", { class: "puces", role: "group", "aria-label": libelle || tr("Filtrer") });
  const dessiner = () => {
    for (const [v, b] of boutons) b.setAttribute("aria-pressed", v === courant ? "true" : "false");
  };
  for (const o of options) {
    const b = h("button", { type: "button", class: "puce", "aria-pressed": "false", onclick: () => definir(o.valeur, true) }, o.libelle, o.nombre !== undefined && o.nombre !== null ? h("span", { class: "puce-nombre" }, o.nombre) : null);
    boutons.set(o.valeur, b);
    liste.append(b);
  }
  function definir(v, notifier = false) {
    courant = v;
    dessiner();
    const b = boutons.get(v);
    if (b && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
    if (notifier && onchange) onchange(v);
  }
  dessiner();
  return { noeud: liste, definir: (v) => definir(v), valeur: () => courant };
}

// Mini-langage des textes de conditions : lignes « - » en liste, **gras**, _italique_, [texte](lien), {variables}.
export function markup(texte, vars = {}) {
  const remplace = texte.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const racine = document.createDocumentFragment();
  let liste = null;
  for (const ligne of remplace.split("\n")) {
    if (ligne.startsWith("- ")) {
      if (!liste) {
        liste = h("ul");
        racine.append(liste);
      }
      liste.append(h("li", null, inline(ligne.slice(2))));
      continue;
    }
    liste = null;
    racine.append(ligne.trim() === "" ? h("div", { class: "espace" }) : h("p", null, inline(ligne)));
  }
  return racine;
}

export function inline(texte) {
  const frag = document.createDocumentFragment();
  const re = /\*\*(.+?)\*\*|_(.+?)_|\[(.+?)\]\((.+?)\)/g;
  let dernier = 0;
  for (const m of texte.matchAll(re)) {
    if (m.index > dernier) frag.append(texte.slice(dernier, m.index));
    if (m[1] !== undefined) frag.append(h("strong", null, m[1]));
    else if (m[2] !== undefined) frag.append(h("em", null, m[2]));
    else frag.append(/^https?:\/\//.test(m[4]) ? h("a", { href: m[4], target: "_blank", rel: "noopener" }, m[3]) : m[3]);
    dernier = m.index + m[0].length;
  }
  if (dernier < texte.length) frag.append(texte.slice(dernier));
  return frag;
}

export const num = (v) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

// Un champ de montant (le reste est dans views/champ-montant.mjs, chargé à la demande par les écrans de l'accueil) : jamais type="number", qui lisait
// « 1.800 » comme 1,8. Un nombre passé en valeur est arrondi au centime : « 33.333 » prérempli se relirait trente-trois mille.
export const entreeMontant = (attrs) => h("input", { type: "text", inputmode: "decimal", autocomplete: "off", enterkeyhint: "done", ...attrs, ...(typeof attrs.value === "number" ? { value: String(Math.round(attrs.value * 100) / 100) } : {}) });

// Champ de fichier au style de l'outil (FI-15) : zone de dépôt, formats et poids admis, nom et poids du fichier choisi, retrait,
// erreur de type ou de poids, utilisable au clavier. Les champs de fichier visibles déjà écrits par les écrans sont habillés de même
// (mouvement.mjs) ; un écran neuf appelle depot(). `max` en octets.
export function depot({ id, accept = "", multiple = false, max = 0, onchange = null } = {}) {
  const input = h("input", { id, type: "file", accept: accept || null, multiple, "data-poids-max": max || null, onchange });
  const cadre = h("div", { class: "depot-cadre" }, input);
  habillerFichier(input);
  return cadre;
}

// Charge une image choisie par l'utilisateur, la réduit et la renvoie en adresse de données (stockée dans les réglages).
export function chargerImage(fichier, maxPx = 800) {
  return new Promise((resolve, reject) => {
    if (!fichier || !fichier.type.startsWith("image/")) return reject(new Error(tr("Ce fichier n'est pas une image.")));
    if (fichier.size > 5 * 1024 * 1024) return reject(new Error(tr("Image trop lourde (5 Mo maximum).")));
    const lecteur = new FileReader();
    lecteur.onerror = () => reject(new Error(tr("Lecture de l'image impossible.")));
    lecteur.onload = () => {
      // Un SVG reste tel quel, il ne pèse presque rien et reste net à l'impression.
      if (fichier.type === "image/svg+xml") return resolve(lecteur.result);
      const img = new Image();
      img.onerror = () => reject(new Error(tr("Image illisible.")));
      img.onload = () => {
        const echelle = Math.min(1, maxPx / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * echelle);
        canvas.height = Math.round(img.height * echelle);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/png"));
      };
      img.src = lecteur.result;
    };
    lecteur.readAsDataURL(fichier);
  });
}

export function slug(texte) {
  return (texte || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Petites icônes en traits (même famille que Lucide), héritent la couleur du texte.
const ICONES = {
  annuler: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"],
  retablir: ["m15 14 5-5-5-5", "M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"],
  soleil: ["M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8", "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"],
  dossiers: ["M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"],
  clients: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],
  partenaires: ["M4 20V8l8-4 8 4v12", "M2.5 20h19", "M9.5 20v-5h5v5", "M9 10.5h.01", "M15 10.5h.01"],
  plus: ["M3 3h7v7H3z", "M14 3h7v7h-7z", "M14 14h7v7h-7z", "M3 14h7v7H3z"],
  recherche: ["M11 3a8 8 0 1 0 0 16 8 8 0 1 0 0-16", "m21 21-4.3-4.3"],
  taches: ["m9 11 3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
  catalogue: ["M12 7v14", "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"],
  analyses: ["M3 3v16a2 2 0 0 0 2 2h16", "M18 17V9", "M13 17V5", "M8 17v-3"],
  journal: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"],
  reglages: ["M21 4h-6", "M11 4H3", "M21 12h-9", "M8 12H3", "M21 20h-4", "M12 20H3", "M15 2v4", "M8 10v4", "M17 18v4"],
  admin: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"],
  groupe: ["M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", "M10 6h4", "M10 10h4", "M10 14h4", "M10 18h4"],
  fermer: ["M18 6 6 18", "m6 6 12 12"],
  retour: ["m15 18-6-6 6-6"],
  deconnexion: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9"],
  cloche: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"],
  clavier: ["M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M6 8h.01", "M10 8h.01", "M14 8h.01", "M18 8h.01", "M8 12h.01", "M12 12h.01", "M16 12h.01", "M7 16h10"],
  ajouter: ["M5 12h14", "M12 5v14"],
  fleche: ["M5 12h14", "m12 5 7 7-7 7"],
  ecran: ["M3 4h18v12H3z", "M8 21h8", "M12 17v4"],
  // Refonte fidèle à la maquette D (07.12.2026) : le logo WhatsApp, le calendrier d'Aujourd'hui, les trois traits de Plus, le billet d'Argent.
  whatsapp: ["M4 20.5l1.2-4.1A8.3 8.3 0 1 1 8.1 19.2Z", "M9 8.5c-.5 3 3 6.8 6.5 6.8l.8-1.8-2.3-1-.9 1c-1.2-.5-2.3-1.6-2.8-2.8l1-.9-1-2.3Z"],
  calendrier: ["M5.5 5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z", "M3.5 10h17", "M8 3v4", "M16 3v4"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  personne: ["M12 4a4 4 0 1 0 0 8 4 4 0 1 0 0-8", "M5 20.5c.6-3.4 3.4-5.5 7-5.5s6.4 2.1 7 5.5"],
  historique: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5", "M12 7v5l4 2"],
  doc: ["M6 3.5h8l4 4v13H6Z", "M14 3.5v4h4", "M9 12h6", "M9 15.5h6"],
  argent: ["M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z", "M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 1 0 0-5.6", "M6.5 9.5v.01", "M17.5 14.5v.01"],
  tarifs: ["M12.59 2.59a2 2 0 0 0-1.41-.59H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l9.41 9.41a2 2 0 0 0 2.83 0l7.17-7.17a2 2 0 0 0 0-2.83z", "M7 7h.01"],
  bateau: ["M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1", "M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76", "M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6", "M12 10v4", "M12 2v3"],
  reservations: ["M8 2v4", "M16 2v4", "M21 14V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8", "M3 10h18", "m16 20 2 2 4-4"],
  messages: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  horloge: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  lune: ["M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"],
  assistant: ["M7.9 20A9 9 0 1 0 4 16.1L2 22Z", "M8 12h.01", "M12 12h.01", "M16 12h.01"],
  du: ["M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1", "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"],
  regles: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z", "M14 2v4a2 2 0 0 0 2 2h4", "M10 9H8", "M16 13H8", "M16 17H8"],
  copier: ["M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  filtrer: ["M3 6h18", "M7 12h10", "M10 18h4"],
  telephone: ["M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"],
  chevron: ["m6 9 6 6 6-6"],
  inverser: ["M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4"],
  actualiser: ["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"],
  coche: ["M20 6 9 17l-5-5"],
  crayon: ["M21.17 6.81a1 1 0 0 0-3.98-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5Z", "m15 5 4 4"],
  ellipsis: ["M12 12h.01", "M19 12h.01", "M5 12h.01"],
  alerte: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"],
  trombone: ["m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"],
  image: ["M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z", "M9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", "m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"],
  envoyer: ["M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z", "m21.854 2.147-10.94 10.939"],
  etincelle: ["M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z", "M20 3v4", "M22 5h-4"],
  billet: ["M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z", "M13 5v2", "M13 17v2", "M13 11v2"],
  panneau: ["M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M15 3v18"],
  // Visionneuse (WA-13) : précédente, suivante, télécharger.
  "chevron-gauche": ["m15 18-6-6 6-6"],
  "chevron-droite": ["m9 18 6-6-6-6"],
  telecharger: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5", "M12 15V3"],
  // D10 : une explication devenue infobulle.
  info: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 16v-4", "M12 8h.01"],
  // Lot C, point 3 : épingle et archives.
  epingle: ["M12 17v5", "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"],
  archive: ["M3 4h18v4H3z", "M5 8v12h14V8", "M10 12h4"],
  // Refonte de la coque (06.12.2026) : « Dire » (une bulle et un plus), « Coller » (un presse-papiers), « Ce truc ne va pas » (un drapeau).
  dire: ["M4 5.5h16v11H10l-4.5 3.5v-3.5H4Z", "M12 8v5.5", "M9.25 10.75h5.5"],
  coller: ["M9 4h6v3H9z", "M15 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2", "M9 12h6", "M9 16h4"],
  drapeau: ["M5 21V4", "M5 4h11l-2 4 2 4H5"],
};
export function icone(nom, taille = 18) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: String(taille), height: String(taille), fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(k, v);
  for (const d of ICONES[nom]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
