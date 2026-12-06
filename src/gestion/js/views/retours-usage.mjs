// « Usage » (#/retours/usage) : ce que le journal accepté montre, pour l'administration de l'éditeur seule. Durée des tâches, abandons, minutes
// perdues, et ce que deviennent les propositions de l'Assistant (validée, corrigée, redemandée, refaite à la main, écartée). Les chiffres viennent de
// la base (usage_synthese, migration 277) ; rien ici n'est inventé : sans journal accepté, l'écran le dit et ne montre aucun chiffre.
// Une pause ou un effacement de la personne se voit en tête. Ce que ces chiffres ne disent pas est écrit en bas.
import { etat, entitesAccessibles } from "../etat.mjs";
import { h, vider } from "../ui.mjs";
import { tr, pluriel } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { acces } from "../retours-envoi.mjs";
import { rangerTaches, nomTache, dureeCourte, issuesAssistant, POIDS_ISSUE, ligneJournal, nomEcran } from "../retours-calc.mjs";
import { quand } from "./retours.mjs";

const JOURS = 28;

export async function vueUsage() {
  const a = await acces();
  const racine = h("div", { class: "rt-page rt-usage" });
  let entite = null;
  async function charger() {
    const depuis = new Date(Date.now() - JOURS * 864e5).toISOString();
    const s = await a.usageSynthese({ entiteId: entite, depuis });
    vider(racine);
    if (!s || s.erreur) {
      racine.append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire l'usage pour l'instant.")), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
      return;
    }
    racine.append(rendre(s));
  }
  const choixEntite = () => {
    const l = (etat.brut && etat.brut.entites ? entitesAccessibles() : []) || [];
    if (l.length < 2) return null;
    const sel = h("select", { "aria-label": tr("Entreprise"), onchange: (e) => ((entite = e.target.value || null), charger()) }, h("option", { value: "" }, tr("Toutes les entreprises")), l.map((x) => h("option", { value: x.id, selected: x.id === entite }, x.nom)));
    return h("label", { class: "rt-filtre-ent" }, h("span", null, tr("Entreprise")), sel);
  };
  function rendre(s) {
    const personnes = s.personnes || [];
    const acceptes = personnes.filter((p) => p.accepte_le);
    const bandeaux = [
      !acceptes.length ? h("p", { class: "rt-bandeau" }, tr("Personne n'a encore accepté le journal. Rien n'est noté : aucun chiffre ci-dessous.")) : null,
      ...personnes.filter((p) => p.accepte_le && p.pause_depuis).map((p) => h("p", { class: "rt-bandeau" }, tr("{nom} a mis le journal en pause depuis {quand}. Rien n'est noté depuis.", { nom: p.prenom || tr("Une personne"), quand: quand(p.pause_depuis) }))),
      ...personnes.filter((p) => p.accepte_le && p.efface_le).map((p) => h("p", { class: "rt-bandeau" }, tr("{nom} a effacé ce qui était noté le {quand}. Seul ce qui suit apparaît.", { nom: p.prenom || tr("Une personne"), quand: quand(p.efface_le) }))),
    ];
    const taches = rangerTaches(s.taches, JOURS);
    const total = taches.reduce((n, x) => n + x.perdu, 0);
    const max = Math.max(1, ...taches.map((x) => x.perdu));
    const noms = issuesAssistant();
    const assistant = (s.assistant || []).slice().sort((x, y) => (POIDS_ISSUE[x.issue] ?? 9) - (POIDS_ISSUE[y.issue] ?? 9));
    const totA = assistant.reduce((n, x) => n + x.n, 0);
    const maxA = Math.max(1, ...assistant.map((x) => x.n));
    const derniers = s.derniers || [];
    return h("div", null,
      choixEntite(),
      ...bandeaux,
      taches.length ? h("p", { class: "rt-lead" }, h("strong", null, tr("Environ {n} minutes perdues par semaine", { n: total })), `. ${tr("Sur les {j} derniers jours, d'après ce qui a été noté. Une estimation.", { j: JOURS })}`) : null,
      taches.length
        ? h("section", { class: "boite rt-u" }, h("h2", null, tr("Où le temps se perd")),
          h("table", { class: "rt-t" }, h("thead", null, h("tr", null, [tr("Tâche"), tr("Par sem."), tr("Durée"), tr("Rapide"), tr("Touchers"), tr("Abandons"), tr("Minutes perdues")].map((x, i) => h("th", { class: i ? "d" : "" }, x)))),
            h("tbody", null, taches.map((x) => h("tr", null,
              h("th", { scope: "row" }, nomTache(x.type), x.refus ? h("small", null, pluriel(x.refus, "saisie refusée", "saisies refusées")) : null),
              h("td", { class: "d num", "data-l": tr("Par sem.") }, String(x.parSemaine)), h("td", { class: "d num", "data-l": tr("Durée") }, dureeCourte(x.mediane_s)), h("td", { class: "d num", "data-l": tr("Rapide") }, dureeCourte(x.p25_s)),
              h("td", { class: "d num", "data-l": tr("Touchers") }, String(x.touchers_moy)), h("td", { class: "d num", "data-l": tr("Abandons") }, String(x.abandons)),
              h("td", { class: "rt-perte" }, h("span", { class: "rt-barre" }, h("i", { style: `width:${Math.round((x.perdu / max) * 100)}%` })), h("b", { class: "num" }, `${x.perdu} min`)))))),
          h("p", { class: "rt-def" }, tr("Minutes perdues : l'écart entre la durée habituelle et le quart le plus rapide, plus le temps des abandons, ramené à une semaine.")))
        : acceptes.length ? vide(tr("Pas encore de tâche mesurée"), tr("Les chiffres apparaissent dès que le journal a noté des tâches terminées ou abandonnées.")) : null,
      assistant.length
        ? h("section", { class: "boite rt-u" }, h("h2", null, tr("Après une proposition de l'Assistant")), h("small", null, pluriel(totA, "proposition", "propositions")),
          h("ul", { class: "rt-as" }, assistant.map((x) => h("li", null, h("span", null, noms[x.issue] || x.issue, x.issue === "main" ? h("small", null, tr("déduit")) : null), h("span", { class: "rt-barre" }, h("i", { style: `width:${Math.round((x.n / maxA) * 100)}%` })), h("b", { class: "num" }, `${totA ? Math.round((x.n / totA) * 100) : 0} %`)))))
        : null,
      derniers.length
        ? h("section", { class: "boite rt-u" }, h("h2", null, tr("Les dernières lignes du journal")), h("ol", { class: "rt-etapes rt-j" }, derniers.slice(0, 30).map((e) => h("li", null, h("span", { class: "num" }, quand(e.cree_le)), h("span", null, ligneJournal(e)), h("small", null, nomEcran(e.ecran))))))
        : null,
      h("details", { class: "boite rt-u rt-limites" }, h("summary", null, tr("Ce que ces chiffres ne disent pas")),
        h("ul", null, [tr("Pourquoi une saisie s'arrête : un client devant elle ressemble à un abandon"), tr("Ce qui se passe dans WhatsApp ou au téléphone, ni si un message ouvert est parti"), tr("Les intentions, l'humeur, la qualité d'une réponse acceptée"), tr("« Refaite à la main » est une déduction : la même tâche dans les 3 minutes"), tr("Une semaine d'une seule personne donne peu de cas : lire les tendances sur quatre semaines avant de changer un écran")].map((x) => h("li", null, x)))));
  }
  await charger();
  return racine;
}
