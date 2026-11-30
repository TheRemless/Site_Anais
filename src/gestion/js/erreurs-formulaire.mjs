// Formulaires (MR-14, 29.11.2026) : l'erreur sous le champ fautif, le résumé en tête quand il y en a plusieurs, le focus et le défilement,
// la validation à la sortie du champ et à l'envoi, et le bouton « en cours ». Les règles sont dans formulaires-calc.mjs.
// Mêmes identifiant (« <champ>-erreur ») et classe que erreurChamp de ui.mjs : les blocs de champs partagés (voucher) restent compatibles.
import { h, vider } from "./ui.mjs";
import { cibleDefilement, ATTENTE, attenteRestante } from "./formulaires-calc.mjs";
import { tr } from "./i18n.mjs";
import "./feuille-formulaires.mjs";

const sansMouvement = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const CHAMP = "input, select, textarea";

// Un clic commence avant la sortie du champ : poser le message tout de suite déplacerait le bouton sous le doigt et perdrait le clic.
// La validation attend donc que le pointeur soit relâché.
let pointeur = false;
let ecoute = false;
function suivrePointeur() {
  if (ecoute) return;
  ecoute = true;
  document.addEventListener("pointerdown", () => (pointeur = true), true);
  // Une liste native peut avaler le relâchement : la première touche le remplace.
  for (const e of ["pointerup", "pointercancel", "keydown"]) document.addEventListener(e, () => (pointeur = false), true);
}
export const apresLeClic = (fn) => {
  if (!pointeur) return void setTimeout(fn, 0);
  const suite = () => {
    document.removeEventListener("pointerup", suite, true);
    document.removeEventListener("pointercancel", suite, true);
    setTimeout(fn, 0);
  };
  document.addEventListener("pointerup", suite, true);
  document.addEventListener("pointercancel", suite, true);
};

const enTeteColle = () => {
  const b = document.querySelector(".barre-haut");
  if (!b) return 0;
  const s = getComputedStyle(b);
  return s.display !== "none" && (s.position === "sticky" || s.position === "fixed") ? b.getBoundingClientRect().height : 0;
};
const piedFixe = () => {
  const n = [...document.querySelectorAll(".barre-onglets")].find((x) => getComputedStyle(x).position === "fixed" && x.getClientRects().length);
  return n ? n.getBoundingClientRect().height : 0;
};

// Met le champ sous les yeux (replis ouverts, sous l'en-tête collant) puis lui donne le focus. Le focus part tout de suite, dans le geste
// de la personne : sur téléphone, c'est ce qui ouvre le clavier.
export function allerAuChamp(controle) {
  for (let d = controle.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) d.open = true;
  controle.focus({ preventScroll: true });
  const fenetre = controle.closest(".modal");
  if (fenetre) return void controle.scrollIntoView({ block: "center", behavior: sansMouvement() ? "auto" : "smooth" });
  const bloc = controle.closest(".champ") || controle;
  const montrer = () => {
    const r = bloc.getBoundingClientRect();
    const vv = window.visualViewport;
    const top = cibleDefilement({ haut: r.top, bas: r.bottom, y: window.scrollY, enTete: enTeteColle(), piedFixe: piedFixe(), hauteur: vv ? vv.height : window.innerHeight, tactile: matchMedia("(pointer: coarse)").matches });
    if (top !== null) window.scrollTo({ top, behavior: sansMouvement() ? "auto" : "smooth" });
  };
  montrer();
  // Un défilement déjà en cours (Tab puis Entrée aussitôt) ou le clavier qui s'ouvre peut laisser le champ hors de vue : second regard.
  setTimeout(() => {
    if (document.activeElement !== controle) return;
    const r = controle.getBoundingClientRect();
    const vv = window.visualViewport;
    if (r.top < enTeteColle() || r.bottom > (vv ? vv.height : window.innerHeight) - piedFixe()) montrer();
  }, 450);
}

// `collecter()` rend toutes les erreurs du moment : [{ id, message, contexte }], `id` étant l'identifiant du champ fautif.
// `titreResume(n)` : le titre du résumé quand il y a plus d'une erreur.
export function suivreErreurs(form, collecter, { titreResume = (n) => tr("{n} points à corriger", { n }) } = {}) {
  suivrePointeur();
  form.setAttribute("novalidate", "");
  const montrees = new Map(); // id → message affiché
  const touches = new Set(); // champs changés par la personne
  let soumis = false;
  const resume = h("div", { class: "resume-erreurs", hidden: true, role: "group" });
  const annonce = h("p", { class: "visuellement-cache", role: "alert" });
  form.prepend(resume, annonce);
  const parId = (id) => form.querySelector(`#${CSS.escape(id)}`);

  // Les erreurs dont le champ est à l'écran, dans l'ordre de la page.
  const courantes = () => {
    const liste = collecter().map((e) => ({ ...e, controle: parId(e.id) })).filter((e) => e.controle && !e.controle.closest("[hidden]"));
    liste.sort((a, b) => (a.controle.compareDocumentPosition(b.controle) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const vus = new Set();
    return liste.filter((e) => !vus.has(e.id) && vus.add(e.id));
  };

  const aides = (controle) => {
    const zone = controle.closest(".champ");
    if (!zone) return [];
    return [...zone.querySelectorAll(":scope > .aide")].map((a, i) => (a.id || (a.id = `${controle.id}-aide${i || ""}`), a.id));
  };
  function effacer(id) {
    const avait = montrees.delete(id);
    const p = parId(`${id}-erreur`);
    if (p) p.remove();
    const c = parId(id);
    // Un champ sans erreur garde ses attributs tels quels.
    if (!c || (!avait && !p && !c.matches("[aria-invalid], [data-invalide]"))) return;
    c.removeAttribute("aria-invalid");
    c.removeAttribute("data-invalide");
    const reste = aides(c);
    if (reste.length) c.setAttribute("aria-describedby", reste.join(" "));
    else c.removeAttribute("aria-describedby");
  }
  function poser({ id, message, controle }) {
    let p = parId(`${id}-erreur`);
    if (!p) {
      p = h("p", { id: `${id}-erreur`, class: "erreur-champ" });
      const zone = controle.closest(".champ");
      // Un champ à liste déroulante : la liste s'ouvre au focus sous le champ, le message se pose donc au-dessus de lui.
      if (zone && controle.getAttribute("role") === "combobox") controle.before(p);
      else if (zone) zone.append(p);
      else (controle.closest(".ajouts") || controle).after(p);
    }
    // Posée par un bloc partagé (erreurChamp) : le résumé et ce module l'annoncent, pas deux fois.
    p.removeAttribute("role");
    if (p.textContent !== message) p.textContent = message;
    // Un bouton n'a pas d'état « invalide » : il est seulement relié au message.
    if (controle.matches(CHAMP)) controle.setAttribute("aria-invalid", "true");
    else controle.setAttribute("data-invalide", "");
    controle.setAttribute("aria-describedby", [`${id}-erreur`, ...aides(controle)].join(" "));
    montrees.set(id, message);
  }
  function majResume(liste = courantes()) {
    const visibles = liste.filter((e) => montrees.has(e.id));
    resume.hidden = !(soumis && visibles.length > 1);
    if (resume.hidden) return void vider(resume);
    const cle = JSON.stringify(visibles.map((e) => [e.id, e.message, e.contexte]));
    if (resume.dataset.cle === cle && resume.firstChild) return;
    resume.dataset.cle = cle;
    const titre = h("p", { class: "resume-erreurs-titre", id: `${form.id || "formulaire"}-resume` }, titreResume(visibles.length));
    resume.setAttribute("aria-labelledby", titre.id);
    resume.replaceChildren(titre, h("ul", null, visibles.map((e) => h("li", null, h("a", { href: location.hash || "#/", "data-champ": e.id, onclick: (ev) => { ev.preventDefault(); const c = parId(e.id); if (c) allerAuChamp(c); } }, e.contexte ? `${e.contexte} : ${e.message}` : e.message)))));
  }

  // Après une frappe ou un redessin : les erreurs affichées suivent la valeur (disparues dès qu'elle est valide), aucune ne naît ici.
  function rafraichir() {
    const liste = courantes();
    const encore = new Map(liste.map((e) => [e.id, e]));
    for (const id of [...montrees.keys()]) {
      const e = encore.get(id);
      if (!e) effacer(id);
      else poser(e);
    }
    // Un message laissé par un bloc partagé alors que la valeur est valide.
    for (const p of form.querySelectorAll(".erreur-champ[id$='-erreur']")) if (!montrees.has(p.id.slice(0, -"-erreur".length))) effacer(p.id.slice(0, -"-erreur".length));
    majResume(liste);
  }
  function sortie(id) {
    // Le focus est revenu sur le même champ (redessin de l'écran) : il n'a pas été quitté.
    if (!form.isConnected || (document.activeElement && document.activeElement.id === id)) return;
    const liste = courantes();
    const e = liste.find((x) => x.id === id);
    if (!e) effacer(id);
    else if (soumis || touches.has(id) || montrees.has(id)) {
      // Une erreur qui apparaît à la sortie du champ se dit une fois, avec le nom du champ.
      const neuve = montrees.get(id) !== e.message;
      poser(e);
      const libelle = e.controle.labels && e.controle.labels[0] ? e.controle.labels[0].textContent.trim() : "";
      if (neuve) annonce.textContent = libelle ? `${libelle} : ${e.message}` : e.message;
    }
    majResume(liste);
  }

  const saisie = (ev) => {
    if (ev.target && ev.target.id) touches.add(ev.target.id);
    annonce.textContent = "";
    if (montrees.size) rafraichir();
  };
  form.addEventListener("input", saisie);
  form.addEventListener("change", saisie);
  form.addEventListener("focusout", (ev) => {
    const id = ev.target && ev.target.id;
    if (id && ev.target.matches(CHAMP)) apresLeClic(() => sortie(id));
  });

  return {
    // À l'envoi : tout s'affiche, le focus va au premier champ fautif. Rend true s'il n'y a rien à corriger.
    soumettre() {
      soumis = true;
      const liste = courantes();
      for (const id of [...montrees.keys()]) effacer(id);
      for (const p of form.querySelectorAll(".erreur-champ[id$='-erreur']")) effacer(p.id.slice(0, -"-erreur".length));
      liste.forEach(poser);
      majResume(liste);
      annonce.textContent = "";
      if (!liste.length) return true;
      const premier = liste[0];
      const dejaLa = document.activeElement === premier.controle;
      allerAuChamp(premier.controle);
      // Un seul message, champ qui change : le lecteur d'écran lit le champ et son erreur. Sinon on l'annonce une fois.
      if (liste.length > 1) annonce.textContent = titreResume(liste.length);
      else if (dejaLa) annonce.textContent = premier.message;
      return false;
    },
    rafraichir,
    oublier() {
      soumis = false;
      for (const id of [...montrees.keys()]) effacer(id);
      majResume([]);
    },
  };
}

// Ces formulaires portent « data-sans-attente » : l'état « en cours » commun (lot de style, PR 389) ne s'y ajoute pas à celui-ci, qui
// a en plus son libellé d'attente. À remplacer par le commun quand il saura changer le libellé.
// Bouton d'envoi : inactif dès le premier geste, libellé d'attente après 200 ms (gardé 400 ms au moins), message au-delà de 10 s.
// Rend { fin() } : à appeler quand l'enregistrement a échoué (après une réussite, l'écran change).
export function boutonEnCours(bouton, { attente = tr("Enregistrement…"), long = null } = {}) {
  const avant = bouton.textContent;
  const avaitFocus = document.activeElement === bouton;
  let depuis = null;
  bouton.disabled = true;
  bouton.setAttribute("aria-busy", "true");
  const montrer = setTimeout(() => {
    depuis = performance.now();
    bouton.textContent = attente;
    bouton.classList.add("envoi-en-attente");
  }, ATTENTE.apres);
  const trop = long ? setTimeout(() => (long.textContent = tr("L'enregistrement est long. Gardez cet écran ouvert.")), ATTENTE.long) : null;
  return {
    async fin(libelle = avant) {
      clearTimeout(montrer);
      clearTimeout(trop);
      const reste = attenteRestante(depuis, performance.now());
      if (reste) await new Promise((r) => setTimeout(r, reste));
      if (long) long.textContent = "";
      bouton.textContent = libelle;
      bouton.classList.remove("envoi-en-attente");
      bouton.removeAttribute("aria-busy");
      bouton.disabled = false;
      // Le bouton désactivé avait perdu le focus : on le lui rend, sauf si la personne est allée ailleurs.
      if (avaitFocus && (!document.activeElement || document.activeElement === document.body)) bouton.focus({ preventScroll: true });
    },
  };
}
