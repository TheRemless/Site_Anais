// « Ce truc ne va pas » : la feuille Signaler (refonte, lot Signaler, 06.12.2026), ouverte par window.G_SIGNALER.ouvrir({ ecran, dossierId }).
// Elle dit ce qui ne va pas au clavier ou à la dictée du clavier ; le modèle (fonction « retours », Haiku) pose deux ou trois questions courtes
// qui ne servent qu'à préciser, puis la personne relit le résumé, choisit la gravité et envoie à l'éditeur. Plafond atteint, limite du jour, modèle en
// panne ou pas de réseau : le retour part SANS questions ni résumé, jamais bloqué. L'image de l'écran est une option décochée à chaque retour,
// masquée avant la photo ; elle reste dans un stockage privé. Hors connexion, le retour attend sur l'appareil (retours-file.mjs).
import { etat, entiteActive, nomClient } from "./etat.mjs";
import { h, modal, icone, toast, vider } from "./ui.mjs";
import { tr, langueActive } from "./i18n.mjs";
import { acces, envoyerRetour, chargerStyle, enAttente } from "./retours-envoi.mjs";
import { identifiant, contexteRetour, ecranDe, nomEcran, controlerRetour, resumeLocal, gestesAJoindre, ligneJournal, libelleGravite, GRAVITES, TEXTE_MAX, motifMasque, nomsDepuis } from "./retours-calc.mjs";

const cleBrouillon = () => `gestion-signaler-brouillon:${(etat.session && etat.session.id) || "aucun"}`;
const lireBrouillon = () => {
  try {
    return localStorage.getItem(cleBrouillon()) || "";
  } catch {
    return "";
  }
};
const garderBrouillon = (texte) => {
  try {
    if (String(texte || "").trim()) localStorage.setItem(cleBrouillon(), texte);
    else localStorage.removeItem(cleBrouillon());
  } catch {
    // rien d'autre à faire
  }
};

// Une seule feuille à la fois. L'état d'un retour en cours survit à la fermeture de la feuille (« Plus tard » garde le texte) mais pas au rechargement.
let ouverte = null;
let etatRetour = null;
// Le mode de travail de l'entreprise (son réglage « fonctionnement »), jamais écrit en dur ici.
const CONVERSATIONS = ["whatsapp", "agent", "assistant", "messages", "dire", "memoire"];
const mode = () => String((etat.db && etat.db.reglages && etat.db.reglages.fonctionnement) || "");
const telephone = () => !matchMedia("(min-width: 900px)").matches;

function nouveau({ ecran, dossierId }) {
  const dossier = dossierId && etat.db ? etat.db.dossiers.find((d) => d.id === dossierId) || null : null;
  const client = dossier ? etat.db.clients.find((c) => c.id === dossier.client_id) || null : null;
  const ent = entiteActive();
  const titreFenetre = (document.querySelector(".modal-fond:not(.rt-fond) .modal h2") || {}).textContent || "";
  const gestes = window.G_SIGNALER && typeof window.G_SIGNALER.gestes === "function" ? window.G_SIGNALER.gestes() : [];
  const d = gestes.filter((e) => e.genre === "geste" || e.genre === "refus").slice(-1)[0];
  return {
    id: identifiant(), pas: "dire", texte: lireBrouillon(), mots: [], questions: [], iq: 0, reponses: [], resume: null, gestes: false, image: null, sansQuestions: false, envoye: null, erreur: "",
    // Ce qu'on sait déjà, jamais redemandé : des codes et des mesures, jamais le texte d'un champ.
    ctx: contexteRetour({ ecran: ecranDe(ecran), feuille: titreFenetre, dossierId: dossier ? dossier.id : null, ref: dossier ? dossier.ref : null, entreprise: ent ? ent.nom : "", mode: mode(), appareil: telephone() ? "tel" : "bureau", largeur: innerWidth, hauteur: innerHeight, langue: langueActive(), dernierGeste: d ? d.code : null }),
    nomClient: client ? nomClient(client) : null, journal: gestesAJoindre(gestes),
  };
}

// ---- L'image de l'écran : noms, numéros, montants et tout ce qui est tapé masqués avant la photo ----
function nomsConnus() {
  const db = etat.db || {};
  const listes = [
    (db.clients || []).flatMap((c) => [c.prenom, c.nom, [c.prenom, c.nom].filter(Boolean).join(" "), c.hotel, c.email, c.telephone]),
    (db.partenaires || []).flatMap((p) => [p.nom, p.contact]),
    ((etat.brut && etat.brut.profils) || []).flatMap((p) => [p.nom]),
  ];
  return nomsDepuis(listes);
}
async function capturerEcran() {
  const { default: html2canvas } = await import("../vendor/html2canvas.mjs");
  const motif = motifMasque(nomsConnus());
  const plein = await Promise.race([
    html2canvas(document.documentElement, {
      scale: 1, backgroundColor: "#ffffff", logging: false, useCORS: true, x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, windowWidth: innerWidth, windowHeight: innerHeight,
      ignoreElements: (el) => !!(el.classList && el.classList.contains("rt-fond")),
      onclone: (doc) => {
        // Masquage « squelette » : seuls les repères de l'outil gardent leur texte (titres, menus, étiquettes, boutons, en-têtes de tableau). Tout le reste (listes,
        // cellules, paragraphes, notes) est caché, car un nom que la liste ne connaît pas (voyageur, surnom, autre agence) ne se devine pas. Dans une conversation
        // (Assistant, WhatsApp, messages types, Dire), seuls les titres et le menu restent.
        const strict = CONVERSATIONS.includes(ecranDe(location.hash)) || !!document.querySelector(".modal.dire");
        const REPERES = strict ? "h1, h2, nav, .menu, .barre-onglets" : "h1, h2, h3, th, label, legend, summary, nav, .menu, .barre-onglets, .modal-tete, button, .entete, .onglet, .lien-ecran";
        const cache = (t) => t.replace(/[^\s]/g, "█").slice(0, 40);
        const marche = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        const noeuds = [];
        while (marche.nextNode()) if (marche.currentNode.textContent.trim() && !marche.currentNode.parentElement.closest("script, style")) noeuds.push(marche.currentNode);
        for (const n of noeuds) {
          const repere = n.parentElement.closest(REPERES);
          // Un repère peut contenir un nom (un bouton « Ouvrir Marie ») : le motif des noms connus et des chiffres passe aussi sur lui.
          n.textContent = repere && !n.parentElement.closest("td, li, .carte, .liste, .agent-fil, .wa-liste") ? n.textContent.replace(motif, (m) => "█".repeat(Math.min(m.length, 14))) : cache(n.textContent);
        }
        // Tout ce qui est tapé ou choisi est masqué : un champ est du texte libre, un menu peut nommer un client.
        for (const c of doc.querySelectorAll("input, textarea")) if (!/^(checkbox|radio|hidden|button|submit|file|range)$/.test(c.type) && c.value) (c.value = "█████"), c.setAttribute("value", "█████");
        for (const c of doc.querySelectorAll("textarea")) c.textContent = c.value ? "█████" : "";
        for (const o of doc.querySelectorAll("select option")) o.textContent = o.textContent.replace(motif, (m) => "█".repeat(Math.min(m.length, 14)));
        // Les photos de clients ou de pièces jointes ne partent pas.
        for (const i of doc.querySelectorAll("img:not([data-garder])")) i.style.visibility = "hidden";
      },
    }),
    new Promise((_, non) => setTimeout(() => non(new Error("delai")), 12_000)),
  ]);
  const k = Math.min(1, 900 / plein.width);
  const c = document.createElement("canvas");
  c.width = Math.round(plein.width * k);
  c.height = Math.round(plein.height * k);
  c.getContext("2d").drawImage(plein, 0, 0, c.width, c.height);
  const blob = await new Promise((f) => c.toBlob(f, "image/jpeg", 0.7));
  if (!blob) throw new Error("image");
  return { blob, url: URL.createObjectURL(blob), w: c.width, h: c.height };
}

if (window.G_SIGNALER) window.G_SIGNALER.oublier = () => (etatRetour = null);

export function ouvrirSignaler({ ecran = "", dossierId = null } = {}) {
  if (ouverte) return ouverte.reprendre();
  chargerStyle();
  if (!etat.db || !etat.session) return Promise.resolve(false);
  if (!etatRetour) etatRetour = nouveau({ ecran, dossierId });
  else if (etatRetour.pas !== "envoye") etatRetour.ctx = { ...etatRetour.ctx, ...nouveau({ ecran, dossierId }).ctx };
  const b = etatRetour;
  // Fermée pendant une attente : le résultat tardif est ignoré, la feuille rouverte reprend où la personne en était.
  if (b.pas === "attente") b.pas = b.questions.length ? "questions" : "dire";
  b.enCours = false;
  let fermee = false;
  let attente = 0; // numéro de l'attente en cours : un résultat tardif d'une attente abandonnée est ignoré

  const corps = h("div", { class: "rt-corps" });
  const fermer = modal(tr("Signaler"), corps, { feuille: true, protege: false, classe: "rt", ferme: () => quitter() });
  const fond = corps.closest(".modal-fond");
  if (fond) fond.classList.add("rt-fond");
  // Maquette D : « Mes retours » dans l'en-tête de la feuille, avec le nombre de réponses pas encore lues (et des retours qui attendent le réseau).
  const tete = fond && fond.querySelector(".modal-tete");
  if (tete && !location.hash.startsWith("#/retours")) {
    const nombre = h("span", { class: "n", hidden: true });
    tete.insertBefore(h("a", { class: "rt-mes-retours", href: "#/retours", onclick: (e) => (e.preventDefault(), fermer(), location.hash.startsWith("#/retours") || (location.hash = "#/retours")) }, tr("Mes retours"), nombre), tete.lastElementChild);
    acces()
      .then(async (a) => {
        const l = await a.mesRetours(etat.session.id);
        const n = (l || []).filter((r) => r.lu_par_auteur === false).length + enAttente().length;
        if (n) (nombre.textContent = String(n)), (nombre.hidden = false);
      })
      .catch(() => {});
  }

  function quitter() {
    fermee = true;
    ouverte = null;
    attente++;
    if (b.pas === "dire") garderBrouillon(b.texte);
    if (b.pas === "envoye") etatRetour = null;
  }
  const erreur = (message, champ) => {
    b.erreur = message;
    const z = corps.querySelector(".rt-erreur");
    if (z) z.textContent = message;
    if (champ) {
      const c = corps.querySelector(champ);
      if (c) c.focus();
    }
  };
  const bulle = (qui, texte) => h("li", { class: `rt-b ${qui}` }, h("p", null, texte));

  // ---- Ce qu'on sait déjà ----
  const sait = () => {
    const c = b.ctx;
    return [nomEcran(c.ecran), c.feuille ? `« ${c.feuille} »` : "", c.ref ? [c.ref, b.nomClient].filter(Boolean).join(" ") : "", c.entreprise, c.appareil === "bureau" ? tr("ordinateur") : tr("téléphone")].filter(Boolean).join(", ");
  };
  const bloc = (enfants) => vider(corps).append(...enfants.flat().filter(Boolean));

  // ---- Étape 1 : dire ----
  function rendreDire() {
    const zone = h("textarea", { id: "rt-texte", class: "rt-texte", rows: telephone() ? "5" : "6", maxlength: String(TEXTE_MAX), placeholder: tr("Dites-le comme ça vient, au clavier ou à la dictée du clavier"), "data-autofocus": "", "aria-label": tr("Qu'est-ce qui ne va pas ?") });
    zone.value = b.texte;
    zone.addEventListener("input", () => {
      b.texte = zone.value;
      garderBrouillon(b.texte);
      const z = corps.querySelector(".rt-erreur");
      if (z) z.textContent = zone.value.length >= TEXTE_MAX ? tr("2 000 caractères au plus") : "";
    });
    bloc([
      h("p", { class: "rt-sait" }, tr("Je sais déjà : {quoi}", { quoi: sait() })),
      h("label", { class: "rt-etiquette", for: "rt-texte" }, tr("Qu'est-ce qui ne va pas ?")),
      zone,
      // Maquette D : joindre l'écran dès la première étape (le même geste qu'au résumé, décoché à chaque retour).
      imageBloc(),
      h("p", { class: "rt-doux" }, tr("Ne citez pas de nom de client ni de montant : ce que vous écrivez ici est lu par un modèle de langue pour poser les questions.")),
      h("p", { class: "rt-erreur", role: "alert" }, b.erreur),
      h("div", { class: "rt-pied" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Plus tard")), h("button", { type: "button", class: "principal", onclick: continuer }, tr("Continuer"))),
    ]);
    if (!telephone()) zone.focus();
  }

  // Les questions : demandées au modèle ; sans modèle (plafond, panne, hors ligne) le retour passe directement au résumé.
  async function continuer() {
    const texte = b.texte.trim();
    if (texte.length < 3) return erreur(tr("Écrivez ou dictez d'abord ce qui ne va pas"), "#rt-texte");
    if (b.mots[0] === texte && b.resume) return ((b.pas = "resume"), rendre());
    b.mots = [texte];
    b.questions = [];
    b.iq = 0;
    b.reponses = [];
    b.resume = null;
    b.erreur = "";
    if (navigator.onLine === false) return ((b.sansQuestions = true), resumer());
    b.pas = "attente";
    b.attente = tr("Je prépare quelques questions…");
    rendre();
    const mon = ++attente;
    const a = await acces();
    const r = await a.questions({ entite_id: etat.entiteId, texte, contexte: contexteModele(), langue: langueActive() }).catch(() => ({ erreur: "indisponible" }));
    if (mon !== attente || fermee) return;
    const q = r && Array.isArray(r.questions) ? r.questions.filter((x) => x && x.id && x.q).slice(0, 3) : null;
    if (!q) b.sansQuestions = true;
    b.questions = q || [];
    if (!b.questions.length) return resumer();
    b.pas = "questions";
    rendre();
  }
  const contexteModele = () => ({ ecran: b.ctx.ecran, feuille: b.ctx.feuille, mode: b.ctx.mode, appareil: b.ctx.appareil });

  // ---- Étape 2 : les questions, une à la fois ----
  function rendreQuestions() {
    const faites = b.questions.slice(0, b.iq).map((q, i) => [bulle("as", q.q), b.reponses[i] && b.reponses[i].reponse ? bulle("rt-elle", b.reponses[i].reponse) : bulle("rt-elle rt-passee", tr("Question passée"))]).flat();
    const q = b.questions[b.iq];
    const saisie = q.choix && q.choix.length
      ? h("div", { class: "rt-choix" }, q.choix.map((c) => h("button", { type: "button", class: "secondaire", onclick: () => repondre(c.libelle, c.v) }, c.libelle)))
      : (() => {
          const z = h("textarea", { class: "rt-rep", rows: "2", maxlength: "600", "aria-label": q.q, "data-autofocus": "" });
          z.value = q.encours || "";
          z.addEventListener("input", () => (q.encours = z.value));
          z.addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && !telephone() && (e.preventDefault(), envoyerReponse(z)));
          return h("form", { class: "rt-reponse", onsubmit: (e) => (e.preventDefault(), envoyerReponse(z)) }, z, h("button", { type: "submit", class: "principal" }, tr("Répondre")));
        })();
    bloc([
      h("ol", { class: "rt-fil" }, bulle("rt-elle", b.mots[0]), ...faites, bulle("as", q.q)),
      saisie,
      h("p", { class: "rt-erreur", role: "alert" }, b.erreur),
      h("button", { type: "button", class: "lien", onclick: () => repondre("", "") }, tr("Passer cette question")),
      h("div", { class: "rt-pied" }, h("button", { type: "button", class: "secondaire", onclick: revenir }, tr("Revenir")), h("button", { type: "button", class: "secondaire", onclick: () => resumer() }, tr("Voir le résumé"))),
    ]);
    const c = corps.querySelector(".rt-fil");
    if (c) c.lastElementChild.scrollIntoView({ block: "nearest" });
  }
  const envoyerReponse = (z) => (z.value.trim() ? repondre(z.value.trim(), z.value.trim()) : erreur(tr("Écrivez une réponse, ou passez la question"), ".rt-rep"));
  function repondre(libelle, valeur) {
    const q = b.questions[b.iq];
    b.reponses[b.iq] = { id: q.id, q: q.q, reponse: libelle, valeur };
    b.erreur = "";
    b.iq++;
    if (b.iq >= b.questions.length) return resumer();
    rendre();
  }
  function revenir() {
    if (b.pas === "resume" && b.questions.length) {
      b.pas = "questions";
      b.iq = b.questions.length - 1;
    } else if (b.pas === "questions" && b.iq > 0) b.iq--;
    else b.pas = "dire";
    b.erreur = "";
    rendre();
  }

  // ---- Étape 3 : le résumé, relu par la personne ----
  async function resumer() {
    // Une réponse commencée mais pas validée compte aussi.
    const q = b.questions[b.iq];
    if (b.pas === "questions" && q && !q.choix && q.encours && q.encours.trim() && !b.reponses[b.iq]) b.reponses[b.iq] = { id: q.id, q: q.q, reponse: q.encours.trim(), valeur: q.encours.trim() };
    const reponses = b.reponses.filter((x) => x && x.reponse);
    b.mots = [b.texte.trim(), ...reponses.map((x) => x.reponse)];
    const mon = ++attente;
    let r = null;
    if (!b.sansQuestions && navigator.onLine !== false) {
      b.pas = "attente";
      b.attente = tr("Je mets en forme ce que vous avez dit…");
      rendre();
      const a = await acces();
      r = await a.resume({ entite_id: etat.entiteId, texte: b.texte.trim(), reponses: reponses.map((x) => ({ id: x.id, q: x.q, reponse: x.reponse })), contexte: contexteModele(), langue: langueActive() }).catch(() => null);
      if (mon !== attente || fermee) return;
    }
    const ou = [nomEcran(b.ctx.ecran), b.ctx.feuille ? `« ${b.ctx.feuille} »` : "", b.ctx.entreprise].filter(Boolean).join(", ");
    const modele = r && r.resume && typeof r.resume === "object" ? r.resume : null;
    const local = resumeLocal({ mots: b.mots, ou, reponses: { gravite: (reponses.find((x) => x.id === "gravite") || {}).valeur, attendu: (reponses.find((x) => x.id === "attendu") || {}).reponse } });
    b.resume = modele
      ? { titre: String(modele.titre || local.titre).slice(0, 90), passe: String(modele.passe || local.passe).slice(0, 1200), attendu: String(modele.attendu || "").slice(0, 1200), gravite: GRAVITES.includes(modele.gravite) ? modele.gravite : local.gravite, ou: String(modele.ou || ou).slice(0, 140) }
      : local;
    // Pas de modèle du tout (plafond, panne, hors ligne) : le résumé est ses mots mis au propre, et le retour le dit.
    if (!modele) b.sansQuestions = true;
    b.pas = "resume";
    rendre();
  }
  function rendreResume() {
    const m = b.resume;
    const zone = (nom, libelle, valeur, lignes, max) => {
      const z = h("textarea", { rows: String(lignes), maxlength: String(max), id: `rt-${nom}` });
      z.value = valeur;
      z.addEventListener("input", () => ((m[nom] = z.value), (b.erreur = ""), corps.querySelector(".rt-erreur") && (corps.querySelector(".rt-erreur").textContent = "")));
      return h("label", { class: "rt-f", for: `rt-${nom}` }, h("span", null, libelle), z);
    };
    const ou = h("input", { id: "rt-ou", maxlength: "140", type: "text" });
    ou.value = m.ou;
    ou.addEventListener("input", () => (m.ou = ou.value));
    const gravite = h("fieldset", { class: "rt-f" }, h("legend", null, tr("Gravité")), h("div", { class: "rt-seg" }, GRAVITES.map((g) => h("label", null, h("input", { type: "radio", name: "rt-g", value: g, checked: m.gravite === g, onchange: () => (m.gravite = g) }), h("span", null, libelleGravite(g))))));
    const gestes = b.journal.length
      ? h("div", { class: "rt-f" }, h("label", { class: "rt-coche" }, h("input", { type: "checkbox", checked: b.gestes, onchange: (e) => ((b.gestes = e.target.checked), rendre()) }), h("span", null, tr("Joindre mes derniers gestes"))), b.gestes ? h("ol", { class: "rt-etapes" }, b.journal.map((e) => h("li", null, h("span", { class: "num" }, e.h), ligneJournal(e)))) : null)
      : null;
    bloc([
      b.sansQuestions ? h("p", { class: "rt-doux" }, tr("Le résumé reprend vos mots tels quels, sans l'aide de l'assistant. Relisez-le.")) : null,
      zone("titre", tr("Titre"), m.titre, telephone() ? 2 : 1, 90),
      zone("passe", tr("Ce qui se passe"), m.passe, 3, 1200),
      zone("attendu", tr("Ce que vous attendiez"), m.attendu, 2, 1200),
      gravite,
      h("label", { class: "rt-f", for: "rt-ou" }, h("span", null, tr("Où")), ou),
      h("div", { class: "rt-f" }, h("span", null, tr("Vos mots, tels quels")), h("blockquote", null, b.mots.map((x) => h("p", null, x)))),
      gestes,
      imageBloc(),
      h("p", { class: "rt-joint" }, tr("Joint aussi : {quoi}", { quoi: [b.ctx.entreprise, b.ctx.ref, b.ctx.appareil === "bureau" ? tr("ordinateur") : tr("téléphone")].filter(Boolean).join(", ") })),
      h("p", { class: "rt-erreur", role: "alert" }, b.erreur),
      h("div", { class: "rt-pied" }, h("button", { type: "button", class: "secondaire", onclick: revenir }, tr("Revenir")), h("button", { type: "button", class: "principal rt-envoyer", disabled: !!b.enCours, onclick: envoyer }, b.enCours ? tr("Envoi…") : tr("Envoyer à l'éditeur"))),
    ]);
  }

  // L'image : décochée à chaque retour. Une fois prise, elle se voit avant l'envoi et se retire d'un geste.
  function imageBloc() {
    if (b.image) {
      return h("div", { class: "rt-image" }, h("img", { src: b.image.url, alt: tr("Image de l'écran, noms et montants masqués"), width: b.image.w, height: b.image.h }),
        h("div", null, h("strong", null, tr("Image de l'écran")), h("small", null, tr("Le texte des listes et tout ce qui est tapé sont masqués")), h("button", { type: "button", class: "secondaire mini", onclick: () => (URL.revokeObjectURL(b.image.url), (b.image = null), rendre()) }, tr("Retirer"))));
    }
    return h("div", { class: "rt-f" }, h("label", { class: "rt-coche" }, h("input", { type: "checkbox", checked: false, disabled: !!b.capture, onchange: (e) => e.target.checked && joindre(e.target) }), h("span", null, b.capture ? tr("Je prends l'image…") : tr("Joindre une image de l'écran"))), h("small", { class: "rt-doux" }, tr("Facultatif. Vous la voyez avant l'envoi, seul l'éditeur la lit.")));
  }
  async function joindre(boite) {
    b.capture = true;
    boite.disabled = true;
    if (fond) fond.style.visibility = "hidden";
    try {
      await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
      b.image = await capturerEcran();
    } catch (e) {
      b.image = null;
      b.erreur = tr("L'image n'a pas pu être prise. Le retour peut partir sans elle.");
    } finally {
      b.capture = false;
      if (fond) fond.style.visibility = "";
    }
    if (!fermee) rendre();
  }

  // ---- Envoi ----
  async function envoyer() {
    if (b.enCours) return;
    const m = b.resume;
    const refus = controlerRetour(m);
    if (refus) return erreur(refus.message, refus.champ === "titre" ? "#rt-titre" : refus.champ === "ou" ? "#rt-ou" : "#rt-passe");
    b.enCours = true;
    rendre();
    const retour = {
      id: b.id, entite_id: etat.entiteId, titre: m.titre.trim(), passe: m.passe.trim(), attendu: m.attendu.trim(), gravite: m.gravite || null, ou: m.ou.trim(), mots: b.mots.map((x) => x.slice(0, TEXTE_MAX)).slice(0, 10),
      contexte: b.ctx, etapes: b.gestes ? b.journal : [], sans_questions: !!b.sansQuestions,
    };
    const r = await envoyerRetour(retour, b.image ? b.image.blob : null);
    b.enCours = false;
    if (r.etat === "refus") {
      b.erreur = r.erreur === "trop_de_retours" ? tr("Vous avez envoyé beaucoup de retours en peu de temps. Réessayez dans quelques minutes : le vôtre est gardé ici.") : r.erreur === "stockage_plein" ? tr("L'appareil n'a plus de place pour garder ce retour. Il reste ici : réessayez avec du réseau.") : tr("Le retour n'est pas parti. Il reste ici : réessayez dans un instant.");
      if (!fermee) rendre();
      return;
    }
    garderBrouillon("");
    b.envoye = { etat: r.etat, titre: retour.titre, sansImage: r.sansImage };
    if (b.image) URL.revokeObjectURL(b.image.url);
    b.pas = "envoye";
    window.dispatchEvent(new CustomEvent("gestion:retour-envoye"));
    if (fermee) toast(r.etat === "attente" ? tr("Pas de réseau : le retour est gardé et partira tout seul.") : tr("Envoyé à l'éditeur"));
    else rendre();
  }
  function rendreEnvoye() {
    const attend = b.envoye.etat === "attente";
    bloc([
      h("div", { class: "rt-fin" }, h("span", { class: `rt-coche-g ${attend ? "att" : ""}` }, icone(attend ? "horloge" : "coche", 26)),
        h("h3", null, attend ? tr("Pas de réseau, gardé sur cet appareil") : tr("Envoyé à l'éditeur")), h("p", null, b.envoye.titre),
        h("p", { class: "rt-doux" }, attend ? tr("Il partira tout seul au retour du réseau.") : tr("Sa réponse arrivera dans Mes retours.")),
        b.envoye.sansImage ? h("p", { class: "rt-doux" }, tr("L'image n'est pas partie : elle était trop lourde pour cet appareil.")) : null),
      // Hors connexion, l'écran Mes retours n'est peut-être pas sur l'appareil : le bouton ne se montre qu'une fois le retour parti.
      h("div", { class: "rt-pied" }, attend ? null : h("button", { type: "button", class: "secondaire", onclick: () => (fermer(), location.hash.startsWith("#/retours") || (location.hash = "#/retours")) }, tr("Voir Mes retours")), h("button", { type: "button", class: "principal", onclick: () => fermer() }, tr("Reprendre"))),
    ]);
  }
  function rendreAttente() {
    bloc([
      h("div", { class: "rt-fin" }, h("span", { class: "rt-tourne", "aria-hidden": "true" }), h("p", { role: "status" }, b.attente || tr("Un instant…"))),
      h("div", { class: "rt-pied" }, h("button", { type: "button", class: "secondaire", onclick: () => { attente++; b.sansQuestions = true; b.questions = []; resumer(); } }, tr("Passer, envoyer sans questions"))),
    ]);
  }

  function rendre() {
    if (fermee) return;
    ({ dire: rendreDire, attente: rendreAttente, questions: rendreQuestions, resume: rendreResume, envoye: rendreEnvoye })[b.pas]();
  }
  rendre();
  ouverte = {
    reprendre: () => {
      const f = document.querySelector(".rt-fond");
      if (f) f.focus && f.focus();
      return Promise.resolve(true);
    },
  };
  return Promise.resolve(true);
}
