// Tâches et rappels : un écran pour toute l'entreprise, une section dans chaque dossier, un résumé sur le tableau de bord.
import { etat, peut, equipe, modifier, inserer, supprimer, entiteActive, nomClient, dossiersAnnules, toutesTaches, synchroniser } from "../etat.mjs";
import { h, champ, modal, toast, vider } from "../ui.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
import { vide, lienDossier } from "./commun.mjs";
import { reportsProposes } from "../feuille-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { erreurTitre, suppressionsDifferees, changeAilleurs, pileAnnulable } from "../taches-calc.mjs";
import { redessiner, animerSortie, repriseDe, garderFoyer, jetons } from "../taches-mouvement.mjs";
import { suivreErreurs, boutonEnCours } from "../erreurs-formulaire.mjs";
import { erreurNavigateur, gardeEnvoi, messageEchec, avecDelai, ATTENTE, ecrireUneFois, envoiGarde } from "../formulaires-calc.mjs";

const par = (a, b) => (a.echeance || "9999").localeCompare(b.echeance || "9999") || a.created_at.localeCompare(b.created_at);

// Une tâche supprimée est masquée tout de suite et retirée de la base quand le message « Annuler » s'en va.
// La tâche telle qu'elle est dans la base à cet instant, avant d'écrire par-dessus : un autre appareil a pu la changer (la table n'a pas
// de numéro de version). undefined : elle n'existe plus. null : illisible (réseau), l'écriture dira elle-même ce qu'il en est.
async function lireTache(id) {
  try {
    const r = await avecDelai(toutesTaches(), 4000);
    return r.fini ? r.valeur.find((x) => x.id === id) : null;
  } catch (err) {
    console.warn(err);
    return null;
  }
}
async function changeeAilleurs(ecran) {
  await synchroniser().catch((err) => console.warn(err));
  toast(tr("Cette tâche a changé ailleurs : rien n'a été écrasé, la liste est mise à jour."), true);
  redessiner({ ecran });
}
const ecransDeSuppression = new Map(); // id → l'écran d'où la suppression est partie
const vuesSupprimees = new Map(); // id → la tâche telle qu'elle était à l'écran au moment de « Supprimer »
// Les suppressions pas encore écrites, gardées dans ce navigateur, personne par personne.
const cleAttente = () => `gestion-taches-a-supprimer:${etat.session ? etat.session.id : ""}`;
const garder = {
  lire() {
    try {
      return JSON.parse(localStorage.getItem(cleAttente()) || "[]");
    } catch {
      return [];
    }
  },
  ecrire(ids) {
    try {
      if (ids.length) localStorage.setItem(cleAttente(), JSON.stringify(ids));
      else localStorage.removeItem(cleAttente());
    } catch {
      // stockage refusé : l'attente ne survit pas à la page, rien d'autre ne change
    }
  },
};
const suppressions = suppressionsDifferees({
  garder,
  supprimer: async (id) => {
    const base = await lireTache(id);
    const vue = vuesSupprimees.get(id);
    if (base && vue && changeAilleurs(vue, base)) throw Object.assign(new Error("conflit"), { conflit: true });
    await supprimer("taches", id);
  },
  echec: (id, err) => {
    console.warn(err);
    if (err && err.conflit) return void changeeAilleurs(ecransDeSuppression.get(id));
    toast(messageEchec(err), true);
    redessiner({ ecran: ecransDeSuppression.get(id) });
  },
});
// Une page fermée avant la fin d'un « Annuler » : la suppression est de nouveau proposée, la tâche reste masquée.
function reprendreSuppressions() {
  for (const id of suppressions.laissees(new Set(etat.db.taches.map((t) => t.id)))) {
    const t = etat.db.taches.find((x) => x.id === id);
    suppressions.demander(id);
    vuesSupprimees.set(id, { ...t });
    setTimeout(() => proposerSuppression(t, location.hash), 0);
  }
}
export const tachesDe = (filtre) => {
  reprendreSuppressions();
  return etat.db.taches.filter((t) => !suppressions.masquee(t.id) && filtre(t)).sort(par);
};
// Les tâches d'un dossier annulé n'ont plus à être faites : masquées des listes de travail (Mes tâches, Toute l'équipe, tableau de bord, pastille du menu),
// elles restent sur la fiche du dossier et reviennent si le dossier est rétabli (audit n° 77).
export const tacheActive = (t, annules) => !t.fait && !(t.dossier_id && annules.has(t.dossier_id));
export const mesTaches = () => {
  const annules = dossiersAnnules();
  return tachesDe((t) => tacheActive(t, annules) && t.assignee_id === etat.session.id);
};
export const classe = (t, ajd) => (t.fait ? "" : t.echeance && t.echeance < ajd ? "retard" : t.echeance === ajd ? "jour" : "");

const ajouterJours = (iso, n) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);

// Les actions annulables : un seul message, « Annuler » défait la dernière (aussi par Cmd+Z ou Ctrl+Z, hors d'un champ de texte).
const RESUMES = {
  faite: (n) => (n === 1 ? tr("Tâche faite.") : tr("{n} tâches faites.", { n })),
  remise: (n) => (n === 1 ? tr("Tâche remise à faire.") : tr("{n} tâches remises à faire.", { n })),
  supprimee: (n) => (n === 1 ? tr("Tâche supprimée.") : tr("{n} tâches supprimées.", { n })),
  mixte: (n) => tr("{n} actions sur les tâches.", { n }),
};
function afficherMessage({ n, genre }, annuler, parti) {
  toast(RESUMES[genre](n), false, { action: tr("Annuler l'action"), faire: annuler });
  const zone = document.getElementById("toasts");
  const message = zone.lastElementChild;
  const bouton = message.querySelector("button");
  if (bouton) bouton.setAttribute("aria-keyshortcuts", "Meta+Z Control+Z");
  const guet = new MutationObserver(() => {
    if (message.isConnected) return;
    guet.disconnect();
    parti();
  });
  guet.observe(zone, { childList: true });
  return {
    retirer() {
      guet.disconnect();
      message.remove();
    },
  };
}
const actions = pileAnnulable({ afficher: afficherMessage });
if (typeof window !== "undefined" && typeof document !== "undefined") {
  document.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
    const derniere = actions.derniere();
    // Sur l'écran de l'action ou un écran qui montre des tâches : ailleurs (éditeur de document), Cmd+Z a son propre sens.
    if (!derniere || (location.hash !== derniere.ecran && !document.querySelector("#principal .taches-liste"))) return;
    if (e.target.matches?.('textarea, select, [contenteditable], input:not([type="checkbox"])') || document.querySelector(".modal-fond")) return;
    e.preventDefault();
    actions.annulerDerniere();
  });
}

// Reporter une tâche : demain, dans 2 jours, lundi, dans une semaine. Un choix, c'est fait.
function reporter(t) {
  const r = reportsProposes(aujourdhui());
  const choix = [[tr("Demain"), r.demain], [tr("Dans 2 jours"), r.deuxJours], [tr("Lundi"), r.lundi], [tr("Dans une semaine"), r.semaine]];
  const fermer = modal(
    tr("Reporter « {titre} »", { titre: t.titre }),
    h("div", { class: "modal-corps reporter" }, choix.map(([libelle, jour]) => h("button", { class: "secondaire", type: "button", onclick: async () => {
      fermer();
      const ecran = location.hash;
      try {
        await modifier("taches", t.id, { echeance: jour });
        toast(tr("Reportée au {date}.", { date: formatDate(jour) }));
        redessiner({ ecran, acteur: { id: t.id, role: "reporter" } });
      } catch (err) {
        (console.warn(err), toast(messageEchec(err), true));
      }
    } }, h("span", null, libelle), h("span", { class: "aide" }, formatDate(jour))))),
    { protege: false }
  );
}

// Corriger une tâche en place : titre, note, échéance, personne. Réservé au droit « tâches » (la personne à qui elle est confiée peut la cocher et la reporter).
function modifierTache(t) {
  const titre = h("input", { id: "tm-titre", autocomplete: "off", enterkeyhint: "done", "aria-required": "true", value: t.titre });
  const description = h("textarea", { id: "tm-desc", rows: 3, enterkeyhint: "enter" });
  description.value = t.description || "";
  const echeance = h("input", { id: "tm-ech", type: "date", autocomplete: "off", enterkeyhint: "done", value: t.echeance || "" });
  // La personne actuelle est choisie d'emblée : un enregistrement avant le chargement de l'équipe ne la retire pas.
  const sel = h("select", { id: "tm-qui" }, h("option", { value: "" }, tr("Personne")), t.assignee_id ? h("option", { value: t.assignee_id, selected: true }, t.assignee_id === etat.session.id ? tr("Moi") : "…") : null);
  equipe().then((gens) => {
    const choisi = sel.value;
    sel.replaceChildren(h("option", { value: "" }, tr("Personne")), ...gens.map((p) => h("option", { value: p.user_id }, p.user_id === etat.session.id ? tr("Moi") : p.nom || p.email)));
    if (choisi && !gens.some((p) => p.user_id === choisi)) sel.append(h("option", { value: choisi }, "…"));
    sel.value = choisi;
  });
  const erreur = h("div", { class: "erreur-envoi", role: "alert" });
  const patience = h("p", { class: "aide", role: "status" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
  const garde = gardeEnvoi();
  const form = h(
    "form",
    {
      class: "modal-corps formulaire-tache",
      id: "tm-form",
      "data-sans-attente": "",
      onsubmit: (e) => {
        e.preventDefault();
        garde.lancer(async () => {
          erreur.replaceChildren();
          if (!controle.soumettre()) return;
          const ecran = location.hash;
          const attente = boutonEnCours(bouton, { attente: tr("Enregistrement…"), long: patience });
          try {
            await modifier("taches", t.id, { titre: titre.value.trim(), description: description.value.trim(), echeance: echeance.value || null, assignee_id: sel.value || null });
            fermer(true);
            toast(tr("Tâche modifiée."));
            redessiner({ ecran, acteur: { id: t.id, role: "modifier" } });
          } catch (err) {
            console.warn(err);
            await attente.fin(tr("Réessayer"));
            // Fenêtre fermée pendant l'enregistrement : l'échec se dit quand même.
            if (!form.isConnected) return toast(messageEchec(err), true);
            erreur.replaceChildren(h("p", null, messageEchec(err)));
          }
        });
      },
    },
    h("div", { class: "grille-form" }, champ(tr("Tâche"), titre), champ(tr("Pour le"), echeance, tr("Vide : sans échéance.")), champ(tr("Confiée à"), sel)),
    champ(tr("Note"), description),
    erreur,
    patience,
    h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)
  );
  const controle = suivreErreurs(form, () => erreursTache(titre, echeance));
  const fermer = modal(tr("Modifier la tâche"), form);
}

// Les erreurs d'un formulaire de tâche : le titre, et une date à moitié saisie.
const erreursTache = (titre, echeance) => [
  { id: titre.id, message: erreurTitre(titre.value) },
  { id: echeance.id, message: echeance.validity && echeance.validity.badInput ? erreurNavigateur({ type: "date", illisible: true }) : "" },
].filter((e) => e.message);

// Cocher ou décocher : la case change tout de suite, la ligne attend la réponse (indicateur après 200 ms) puis s'efface et l'écran se
// réordonne sans saut. Un échec, ou aucune réponse en 10 s, remet la ligne comme elle était.
const enCours = new Map(); // id → état visé, tant que l'enregistrement court
async function basculer(t, caseTache) {
  const vise = caseTache.checked;
  if (enCours.has(t.id)) return void (caseTache.checked = enCours.get(t.id));
  enCours.set(t.id, vise);
  const li = caseTache.closest("li");
  const ecran = location.hash;
  let avant = { fait: t.fait, fait_le: t.fait_le ?? null, fait_par: t.fait_par ?? null };
  const patch = { fait: vise, fait_le: vise ? new Date().toISOString() : null, fait_par: vise ? etat.session.id : null };
  li.classList.toggle("faite", vise);
  li.classList.add("sortante");
  const attente = setTimeout(() => li.classList.add("attente"), ATTENTE.apres);
  const finir = () => {
    clearTimeout(attente);
    li.classList.remove("attente");
    enCours.delete(t.id);
  };
  const remettre = () => {
    finir();
    li.classList.remove("sortante");
    li.classList.toggle("faite", !!avant.fait);
    caseTache.checked = !!avant.fait;
    // L'écran a été redessiné pendant l'attente : la nouvelle ligne montre encore l'état visé.
    if (!li.isConnected) redessiner({ ecran });
  };
  const annuler = async (restantes) => {
    const base = await lireTache(t.id);
    if (base === undefined || (base && changeAilleurs(patch, base, ["fait"]))) return changeeAilleurs(ecran);
    try {
      await modifier("taches", t.id, avant);
      // Tant que d'autres actions restent annulables, leur message suffit.
      if (!restantes) toast(tr("Modification annulée."));
      redessiner({ ecran, acteur: { id: t.id, role: "case", imposer: true } });
    } catch (err) {
      console.warn(err);
      toast(messageEchec(err), true);
    }
  };
  const reussi = () => actions.ajouter({ genre: vise ? "faite" : "remise", ecran, annuler });
  const base = await lireTache(t.id);
  if (base === undefined || (base && changeAilleurs(avant, base, ["fait"]))) {
    remettre();
    return changeeAilleurs(ecran);
  }
  if (base) avant = { fait: base.fait, fait_le: base.fait_le ?? null, fait_par: base.fait_par ?? null };
  const ecriture = modifier("taches", t.id, patch);
  let reponse;
  try {
    reponse = await avecDelai(ecriture, ATTENTE.long);
  } catch (err) {
    console.warn(err);
    remettre();
    return toast(messageEchec(err), true);
  }
  if (!reponse.fini) {
    remettre();
    toast(tr("Pas de réponse pour « {titre} » : rien n'est confirmé.", { titre: t.titre }), true, {
      action: tr("Réessayer"),
      faire: () => {
        const c = [...document.querySelectorAll("li[data-tache]")].find((x) => x.dataset.tache === t.id)?.querySelector('input[type="checkbox"]');
        if (c && c.checked !== vise) c.click();
      },
    });
    // La réponse arrive plus tard : l'écran la montre.
    return void ecriture.then(() => (reussi(), redessiner({ ecran })), (err) => console.warn(err));
  }
  finir();
  const sortie = animerSortie(li);
  if (sortie) {
    enCours.set(t.id, vise);
    await fini(sortie);
    enCours.delete(t.id);
  }
  reussi();
  redessiner({ ecran, acteur: { id: t.id, role: "case", quitte: true } });
}

// Le message « Tâche supprimée » et son « Annuler » : la base n'est touchée qu'à son départ.
function proposerSuppression(t, ecran) {
  actions.ajouter({
    genre: "supprimee",
    ecran,
    valider: () => suppressions.executer(t.id),
    annuler: (restantes) => {
      if (!suppressions.annuler(t.id)) return toast(tr("La tâche est déjà supprimée."), true);
      if (!restantes) toast(tr("Suppression annulée."));
      redessiner({ ecran, acteur: { id: t.id, role: "supprimer", imposer: true } });
    },
  });
}

// Supprimer : la ligne s'en va tout de suite, « Annuler » reste 6 secondes ; la base n'est touchée qu'ensuite.
async function retirer(t, li) {
  if (!suppressions.demander(t.id)) return;
  const ecran = location.hash;
  ecransDeSuppression.set(t.id, ecran);
  vuesSupprimees.set(t.id, { ...t });
  const sortie = animerSortie(li);
  proposerSuppression(t, ecran);
  if (sortie) await fini(sortie);
  // Annulée pendant le fondu : l'annulation a déjà redessiné l'écran.
  if (suppressions.masquee(t.id)) redessiner({ ecran, acteur: { id: t.id, role: "supprimer", quitte: true } });
}

// La fin d'un fondu, sans jamais l'attendre au-delà : un onglet caché ne joue pas ses animations.
const fini = (animation) => Promise.race([animation.finished.catch(() => {}), new Promise((r) => setTimeout(r, jetons().sortie + 180))]);

// Les noms de l'équipe, gardés d'un redessin à l'autre : la ligne ne change pas de hauteur quand ils arrivent.
let nomsConnus = new Map();
async function noms() {
  nomsConnus = new Map((await equipe()).map((p) => [p.user_id, p.nom || p.email]));
  return nomsConnus;
}

// Liste de tâches avec case à cocher. `avecDossier` affiche le dossier lié (inutile dans la fiche du dossier).
export function listeTaches(taches, { avecDossier = true } = {}) {
  garderFoyer();
  const ajd = aujourdhui();
  const ul = h("ul", { class: "taches-liste" });
  const spans = new Map();
  const signer = (el, t, m) => (el.textContent = t.assignee_id && m.get(t.assignee_id) ? ` · ${m.get(t.assignee_id)}` : "");
  for (const t of taches) {
    if (suppressions.masquee(t.id)) continue;
    const fait = enCours.has(t.id) ? enCours.get(t.id) : t.fait;
    const dossier = t.dossier_id ? etat.db.dossiers.find((d) => d.id === t.dossier_id) : null;
    const moi = t.assignee_id === etat.session.id;
    const modifiable = moi || peut("taches.ecrire");
    const qui = h("span", null);
    spans.set(t, qui);
    signer(qui, t, nomsConnus);
    ul.append(
      h(
        "li",
        { class: `tache ${fait ? "faite" : ""} ${classe(t, ajd)}`, "data-tache": t.id },
        h("label", { class: "case-tache" },
          h("input", {
            type: "checkbox",
            "data-role": "case",
            checked: fait,
            disabled: !modifiable,
            "aria-label": t.fait ? tr("Marquer « {titre} » comme à faire", { titre: t.titre }) : tr("Marquer « {titre} » comme faite", { titre: t.titre }),
            onchange: (e) => basculer(t, e.target),
          })
        ),
        h(
          "div",
          { class: "tache-texte" },
          avecDossier && dossier ? lienDossier(h("strong", null, t.titre), dossier.id) : h("strong", null, t.titre),
          t.description ? h("span", { class: "tache-meta" }, t.description) : null,
          h("span", { class: "tache-meta" }, t.echeance ? tr("Pour le {date}", { date: formatDate(t.echeance) }) : tr("Sans échéance"), qui, avecDossier && dossier ? [" · ", h("a", { href: `#/dossier/${dossier.id}` }, dossier.ref)] : null)
        ),
        // Les boutons dans leur propre bloc : sur téléphone, ils passent sous le texte au lieu de déborder (trois boutons depuis « Modifier »).
        h("div", { class: "tache-boutons" },
          !t.fait && modifiable ? h("button", { class: "secondaire petit", type: "button", "data-role": "reporter", "aria-label": tr("Reporter la tâche « {titre} »", { titre: t.titre }), onclick: () => reporter(t) }, tr("Reporter")) : null,
          peut("taches.ecrire") ? h("button", { class: "secondaire petit", type: "button", "data-role": "modifier", "aria-label": tr("Modifier la tâche « {titre} »", { titre: t.titre }), onclick: () => modifierTache(t) }, tr("Modifier")) : null,
          peut("taches.ecrire")
            ? h(
                "button",
                {
                  class: "lien danger-texte",
                  type: "button",
                  "data-role": "supprimer",
                  "aria-label": tr("Supprimer la tâche « {titre} »", { titre: t.titre }),
                  onclick: (e) => retirer(t, e.currentTarget.closest("li")),
                },
                tr("Supprimer")
              )
            : null
        )
      )
    );
  }
  noms().then((m) => spans.forEach((el, t) => signer(el, t, m)));
  return ul;
}

// L'envoi d'un ajout vit hors de l'écran : un formulaire redessiné pendant l'attente reste en attente, sans second envoi possible.
const ajouts = new Map(); // identifiant du formulaire → sa garde

// La tâche envoyée et pas encore confirmée, gardée avec son identifiant : un nouvel essai, même après un changement d'écran ou un
// rechargement, ne peut pas la créer deux fois, et rien de tapé n'est perdu.
const envoiDe = (id) => envoiGarde(() => localStorage, `gestion-tache-a-envoyer:${etat.session.id}:${etat.entiteId}:${id}`);
async function ecrireTache(garde, ligne) {
  // Le même titre : le même envoi qu'on reprend. Un autre titre est une autre tâche : rien d'une tâche déjà écrite n'est remplacé.
  const gardee = garde.lire();
  const avant = gardee && gardee.champs[0] === ligne.titre ? gardee : null;
  const idTache = avant ? avant.id : crypto.randomUUID();
  garde.garder({ id: idTache, champs: [ligne.titre, ligne.echeance || "", ligne.assignee_id || ""] });
  let ecrite = null;
  const r = await ecrireUneFois({
    existe: async () => !!avant && !!(ecrite = await lireTache(idTache)),
    inserer: () => inserer("taches", { id: idTache, ...ligne }),
  });
  if (r === "deja") {
    // Déjà là depuis un essai sans réponse : ce qui a été corrigé entre-temps s'applique à elle.
    ecrite ||= await lireTache(idTache);
    await synchroniser();
    const corrige = { echeance: ligne.echeance, assignee_id: ligne.assignee_id };
    if (ecrite && changeAilleurs(corrige, ecrite, Object.keys(corrige))) await modifier("taches", idTache, corrige);
  }
  garde.oublier();
}

// Formulaire d'ajout. `dossierId` lie la tâche à un dossier, sinon elle est libre.
export function formulaireTache(dossierId = null) {
  if (!peut("taches.ecrire")) return null;
  const cle = dossierId || "libre";
  const id = `tache-form-${cle}`;
  // Après le redessin d'une autre action (une case cochée), ce qui était tapé revient.
  const enAttente = envoiDe(id);
  const brouillon = enAttente.lire();
  const repris = repriseDe(id) || (brouillon ? { titre: brouillon.champs[0], echeance: brouillon.champs[1], qui: brouillon.champs[2] } : {});
  const titre = h("input", { id: `t-titre-${cle}`, "data-champ": "titre", autocomplete: "off", enterkeyhint: "send", "aria-required": "true", placeholder: tr("Par exemple : rappeler le client"), value: repris.titre || "" });
  const echeance = h("input", { id: `t-ech-${cle}`, "data-champ": "echeance", type: "date", autocomplete: "off", enterkeyhint: "send", value: repris.echeance || "" });
  const sel = h("select", { id: `t-qui-${cle}`, "data-champ": "qui" }, h("option", { value: etat.session.id }, tr("Moi")));
  equipe().then((gens) => {
    sel.replaceChildren(h("option", { value: "" }, tr("Personne")), ...gens.map((p) => h("option", { value: p.user_id }, p.user_id === etat.session.id ? tr("Moi") : p.nom || p.email)));
    sel.value = "qui" in repris ? repris.qui : etat.session.id;
  });
  const erreur = h("div", { class: "erreur-envoi", role: "alert" });
  const patience = h("p", { class: "aide", role: "status" });
  const bouton = h("button", { class: "secondaire", type: "submit", id: `t-ajouter-${cle}` }, tr("Ajouter la tâche"));
  if (!ajouts.has(id)) ajouts.set(id, gardeEnvoi());
  const garde = ajouts.get(id);
  if (garde.occupe) {
    bouton.disabled = true;
    bouton.setAttribute("aria-busy", "true");
    bouton.textContent = tr("Ajout…");
  }
  const form = h(
    "form",
    {
      class: "formulaire en-ligne tache-form",
      id,
      "data-sans-attente": "",
      onsubmit: async (e) => {
        e.preventDefault();
        if (garde.occupe) return;
        erreur.replaceChildren();
        if (!controle.soumettre()) return;
        const ecran = location.hash;
        const depuisBouton = document.activeElement === bouton;
        const envoye = [titre.value, echeance.value, sel.value];
        const attente = boutonEnCours(bouton, { attente: tr("Ajout…"), long: patience });
        let refus = null;
        await garde.lancer(async () => {
          try {
            await ecrireTache(enAttente, { dossier_id: dossierId, titre: envoye[0].trim(), description: "", echeance: envoye[1] || null, assignee_id: envoye[2] || null, fait: false });
          } catch (err) {
            refus = err;
          }
        });
        // Le formulaire à l'écran n'est peut-être plus celui qui a envoyé.
        const affiche = document.getElementById(id);
        const envoi = affiche && affiche.querySelector('button[type="submit"]');
        if (refus) {
          console.warn(refus);
          await attente.fin(tr("Réessayer"));
          // Écran quitté pendant l'envoi : l'échec va dans un message ; sinon sous le formulaire affiché.
          if (!affiche) return toast(tr("La tâche « {titre} » n'a pas été ajoutée. {message}", { titre: envoye[0].trim(), message: messageEchec(refus) }), true);
          if (affiche !== form) {
            envoi.disabled = false;
            envoi.removeAttribute("aria-busy");
            envoi.textContent = tr("Réessayer");
          }
          return affiche.querySelector(".erreur-envoi").replaceChildren(h("p", null, messageEchec(refus)));
        }
        toast(tr("Tâche ajoutée."));
        // Ajout au bouton : le curseur y reste ; ajout par Entrée : il reste dans le champ, prêt pour la suivante.
        if (depuisBouton && affiche === form) {
          bouton.disabled = false;
          bouton.focus({ preventScroll: true });
        }
        // Les champs enregistrés repartent à vide ; ce qui a été tapé pendant l'enregistrement reste.
        const champs = [...(affiche || form).querySelectorAll("[data-champ]")];
        champs.forEach((c, i) => c.value === envoye[i] && (c.value = c.dataset.champ === "qui" ? etat.session.id : ""));
        redessiner({ ecran });
      },
    },
    h("div", { class: "grille-form" }, champ(tr("Nouvelle tâche"), titre), champ(tr("Pour le"), echeance), champ(tr("Confiée à"), sel)),
    erreur,
    patience,
    h("div", { class: "actions" }, bouton)
  );
  const controle = suivreErreurs(form, () => erreursTache(titre, echeance));
  // Revenu après un échec : la tâche tapée est là, et le formulaire dit qu'elle reste à enregistrer.
  if (brouillon && !garde.occupe) erreur.replaceChildren(h("p", null, tr("« {titre} » n'est pas encore enregistrée : réessayez.", { titre: brouillon.champs[0] })));
  return form;
}

// « Me le rappeler » depuis un dossier : une tâche pour moi, à la date choisie, nommée d'après le client.
function rappelsRapides(dossierId) {
  if (!peut("taches.ecrire")) return null;
  const d = etat.db.dossiers.find((x) => x.id === dossierId);
  const c = d ? etat.db.clients.find((x) => x.id === d.client_id) : null;
  const titre = tr("Relancer {nom}", { nom: c ? nomClient(c) : d ? d.ref : "" });
  let encours = false; // un second tap pendant l'enregistrement ne crée pas une seconde tâche
  const creer = async (jours) => {
    if (encours) return;
    encours = true;
    const ecran = location.hash;
    try {
      const jour = ajouterJours(aujourdhui(), jours);
      await inserer("taches", { dossier_id: dossierId, titre, description: "", echeance: jour, assignee_id: etat.session.id, fait: false });
      toast(tr("Rappel pour le {date}.", { date: formatDate(jour) }));
      redessiner({ ecran });
    } catch (err) {
      console.warn(err);
      toast(messageEchec(err), true);
      encours = false;
    }
  };
  return h("div", { class: "rappels-rapides" }, h("span", { class: "aide" }, tr("Me le rappeler")), [[tr("Demain"), 1], [tr("Dans 2 jours"), 2], [tr("Dans une semaine"), 7]].map(([libelle, n]) => h("button", { class: "secondaire petit", type: "button", id: `rappel-${dossierId}-${n}`, onclick: () => creer(n) }, libelle)));
}

export function sectionTachesDossier(dossierId) {
  const taches = tachesDe((t) => t.dossier_id === dossierId);
  const ouvertes = taches.filter((t) => !t.fait);
  const faites = taches.filter((t) => t.fait);
  const annule = ouvertes.length && dossiersAnnules().has(dossierId);
  return h(
    "section",
    null,
    h("h2", null, tr("Tâches")),
    annule ? h("p", { class: "aide" }, tr("Dossier annulé : ses tâches ne figurent plus dans « Mes tâches » ni dans « Toute l'équipe ». Elles y reviennent si le dossier est rétabli.")) : null,
    rappelsRapides(dossierId),
    ouvertes.length ? listeTaches(ouvertes, { avecDossier: false }) : h("p", { class: "vide-court" }, tr("Aucune tâche en cours pour ce dossier.")),
    faites.length ? h("details", null, h("summary", null, pluriel(faites.length, N_("{n} tâche terminée"), N_("{n} tâches terminées"))), listeTaches(faites, { avecDossier: false })) : null,
    formulaireTache(dossierId)
  );
}

const FILTRES = [["mes", N_("Mes tâches")], ["equipe", N_("Toute l'équipe")], ["faites", N_("Terminées")]];
let filtreCourant = "mes";

export function vueTaches() {
  const ajd = aujourdhui();
  const annules = dossiersAnnules();
  const tout = {
    mes: tachesDe((t) => tacheActive(t, annules) && t.assignee_id === etat.session.id),
    equipe: tachesDe((t) => tacheActive(t, annules)),
    faites: etat.db.taches.filter((t) => t.fait && !suppressions.masquee(t.id)).sort((a, b) => (b.fait_le || "").localeCompare(a.fait_le || "")),
  };
  const groupes = [
    [tr("En retard"), (t) => t.echeance && t.echeance < ajd],
    [tr("Aujourd'hui"), (t) => t.echeance === ajd],
    [tr("À venir"), (t) => t.echeance && t.echeance > ajd],
    [tr("Sans échéance"), (t) => !t.echeance],
  ];
  const corps = h("div");
  const dessiner = () => {
    vider(corps);
    const liste = tout[filtreCourant];
    if (!liste.length) return corps.append(vide(filtreCourant === "faites" ? tr("Aucune tâche terminée récemment") : tr("Rien à faire"), filtreCourant === "mes" ? tr("Aucune tâche ne vous est confiée pour l'instant.") : tr("Aucune tâche dans cette liste.")));
    if (filtreCourant === "faites") return corps.append(listeTaches(liste));
    for (const [titre, test] of groupes) {
      const l = liste.filter(test);
      if (l.length) corps.append(h("section", null, h("h2", null, `${titre} (${l.length})`), listeTaches(l)));
    }
  };
  garderFoyer();
  const onglets = h("div", { class: "onglets" }, FILTRES.map(([k, l]) => h("button", { type: "button", "aria-pressed": k === filtreCourant ? "true" : "false", onclick: (e) => { filtreCourant = k; for (const b of onglets.children) b.setAttribute("aria-pressed", b === e.currentTarget ? "true" : "false"); dessiner(); } }, tr(l))));
  dessiner();
  return h("div", { "data-titre": tr("Tâches") }, h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Tâches")), h("p", { class: "sous" }, entiteActive().nom), h("p", { class: "aide aide-clavier" }, tr("Au clavier : Cmd+Z ou Ctrl+Z annule la dernière action tant que « Annuler » est proposé.")))), formulaireTache(null), h("div", { class: "barre-outils" }, onglets), corps);
}
