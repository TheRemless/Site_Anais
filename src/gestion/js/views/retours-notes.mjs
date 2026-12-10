// « Ce que l'outil note » (#/retours/notes) : ce que le journal d'usage garde et ne garde jamais, ses 20 dernières lignes telles que l'éditeur les lit,
// et les trois gestes de la personne : accepter (le journal est ÉTEINT tant qu'elle ne l'a pas fait), mettre en pause, effacer. Un refus n'enlève aucune
// fonction : Signaler marche sans journal. Une pause se voit chez l'éditeur, et l'écran le dit.
import { h, vider, toast, confirmer, icone } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { acces } from "../retours-envoi.mjs";
import { ligneJournal, nomEcran } from "../retours-calc.mjs";
import { BORNES } from "../retours-codes.mjs";
import { quand } from "./retours.mjs";

const NOTE = [N_("Les écrans ouverts et l'heure"), N_("Les familles de boutons touchés (un bouton, un lien, un onglet), jamais leur texte"), N_("La durée d'une tâche, outil ouvert seulement"), N_("Les saisies abandonnées ou refusées, sans leur contenu"), N_("Ce que vous faites après une proposition de l'Assistant : validée, corrigée, écartée")];
const JAMAIS = [N_("Le texte que vous tapez ou dictez"), N_("Les noms, numéros et montants"), N_("Les messages à l'Assistant et ses réponses"), N_("WhatsApp, vos appels et les autres applications"), N_("Votre position")];

export async function vueNotes() {
  const a = await acces();
  const racine = h("div", { class: "rt-page rt-notes" });
  let busy = false;

  async function charger() {
    const e = await a.usageEtat();
    vider(racine);
    if (!e || e.erreur) {
      racine.append(h("p", { class: "erreur-form", role: "alert" }, e && e.erreur === "migration_manquante" ? tr("Le journal n'est pas encore disponible sur ce serveur.") : tr("Impossible de lire l'état du journal pour l'instant.")), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
      return;
    }
    rendre(e);
  }
  async function agir(f, message) {
    if (busy) return;
    busy = true;
    try {
      const r = await f();
      if (r && r.erreur) toast(tr("Pas enregistré. Réessayez dans un instant."), true);
      else if (message) toast(message);
    } finally {
      busy = false;
      charger();
    }
  }
  const journal = () => import("../retours-journal.mjs");
  function rendre(e) {
    const accepte = !!e.accepte_le;
    const pause = !!e.pause_depuis;
    const statut = h("div", { class: ["boite", "rt-statut", !accepte || pause ? "pause" : ""].join(" ") },
      h("p", null, h("strong", null, !accepte ? tr("L'outil ne note rien pour l'instant") : pause ? tr("En pause depuis {quand}", { quand: quand(e.pause_depuis) }) : tr("L'outil note vos gestes")),
        h("small", null, !accepte ? tr("Signaler un problème marche dans tous les cas. Lisez ce qui serait noté, puis décidez.") : tr("Visible de l'éditeur seul, gardé {n} jours. Il sert à améliorer l'outil, pas à juger votre travail.", { n: BORNES.conservationJours }))),
      h("div", { class: "rt-statut-g" },
        !accepte ? h("button", { type: "button", class: "principal", onclick: () => agir(async () => (await journal()).accepter(), tr("Merci. Mettez en pause ou effacez quand vous voulez.")) }, tr("Accepter")) : null,
        accepte ? h("button", { type: "button", class: pause ? "principal" : "secondaire", onclick: () => agir(async () => (await journal()).pause(!pause), pause ? tr("Les gestes sont de nouveau notés") : tr("Plus rien n'est noté")) }, pause ? tr("Reprendre") : tr("Mettre en pause")) : null,
        accepte || e.efface_le || (e.lignes || []).length ? h("button", { type: "button", class: "lien lien-danger", onclick: effacer }, tr("Effacer le journal")) : null,
        accepte ? h("button", { type: "button", class: "lien lien-danger", onclick: eteindre }, tr("Éteindre le journal")) : null));
    const lignes = e.lignes || [];
    racine.append(
      statut,
      h("div", { class: "rt-deux" },
        h("section", { class: "boite" }, h("h2", null, tr("Noté")), h("ul", null, NOTE.map((x) => h("li", null, icone("coche", 16), h("span", null, tr(x)))))),
        h("section", { class: "boite rt-non" }, h("h2", null, tr("Jamais noté")), h("ul", null, JAMAIS.map((x) => h("li", null, icone("fermer", 16), h("span", null, tr(x))))))),
      h("section", { class: "boite rt-lignes" }, h("h2", null, tr("Les 20 dernières lignes, telles que l'éditeur les lit")),
        lignes.length
          ? h("table", { class: "reg" }, h("thead", null, h("tr", null, h("th", null, tr("Heure")), h("th", null, tr("Écran")), h("th", null, tr("Ligne")), h("th", null, tr("Appareil")))), h("tbody", null, lignes.map((l) => h("tr", null, h("td", { class: "num" }, quand(l.cree_le)), h("td", null, nomEcran(l.ecran)), h("td", null, ligneJournal(l)), h("td", null, l.appareil === "bureau" ? tr("Ordinateur") : tr("Téléphone"))))))
          : h("p", { class: "rt-vide" }, e.efface_le ? tr("Effacé à {quand}", { quand: quand(e.efface_le) }) : accepte ? tr("Rien de noté pour l'instant") : tr("Rien n'est noté : le journal est éteint"))),
      h("p", { class: "rt-doux" }, tr("Un refus n'enlève aucune fonction de l'outil. Vos retours envoyés restent, quoi que vous décidiez ici.")));
  }
  async function effacer() {
    if (!(await confirmer(tr("Effacer ce qui est noté ? Les gestes, les durées et les chiffres d'usage disparaissent aussi chez l'éditeur. Vos retours envoyés restent."), tr("Effacer le journal"), true))) return;
    agir(async () => {
      const r = await (await journal()).effacer();
      return typeof r === "number" || r === undefined ? null : r;
    }, tr("Effacé"));
  }
  async function eteindre() {
    if (!(await confirmer(tr("Éteindre le journal ? Il ne note plus rien et tout ce qui a été noté est effacé, chez l'éditeur aussi. Vous pourrez l'accepter de nouveau."), tr("Éteindre le journal"), true))) return;
    agir(async () => (await journal()).retirer(), tr("Journal éteint, rien n'est noté"));
  }
  await charger();
  return racine;
}
