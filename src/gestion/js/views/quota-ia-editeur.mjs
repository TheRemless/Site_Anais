// Quotas IA des organisations (lot L9, migration 231) : l'écran de l'éditeur du logiciel, monté dans « Suivi de l'assistant » quand le
// compte est l'éditeur (profils.plateforme). Dépense du mois en dollars par organisation, plafond et limites modifiables (journal de chaque
// réglage), alerte du crédit du fournisseur épuisé. Vue à part, montée dans le Suivi et sous « Options des organisations »
// (options-organisation.mjs, R399-05) : un compte éditeur sans entreprise l'atteint sur sa page « Clients ».
import { etat } from "../etat.mjs";
import { h, vider, toast } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { tableauTrie, squelette } from "./analyses-widgets.mjs";
import { lignesEditeur, NIVEAUX, reglageDepuisFormulaire, dateReprise } from "../quota-ia-calc.mjs";

const montant = (x) => (x === null || x === undefined ? "—" : tr("{montant} $", { montant: Number(x).toLocaleString(localeActive(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }));
const CHAMPS = [
  ["ia_plafond_mois", N_("Plafond du mois ($)"), "0.01", "decimal"],
  ["ia_seuil_alerte_pct", N_("Alerte à (%)"), "1", "numeric"],
  ["agent_limite_jour", N_("Échanges de l'Assistant par personne et par jour"), "1", "numeric"],
  ["assistant_limite_jour", N_("Appels de « Coller une demande » par personne et par jour"), "1", "numeric"],
  ["wa_plafond_mois", N_("Plafond WhatsApp du mois ($)"), "0.01", "decimal"],
  ["ameliorations_limite_jour", N_("Demandes d'amélioration par jour"), "1", "numeric"],
  ["wa_reponses_jour", N_("Réponses WhatsApp préparées en 24 heures"), "1", "numeric"],
];
// Une limite que la base ne connaît pas encore (migration 254 pas jouée) n'a pas de champ : la régler serait refusé.
const champsConnus = (limites) => CHAMPS.filter(([cle]) => cle !== "wa_reponses_jour" || cle in limites);
const NOMS_CHAMPS = Object.fromEntries(CHAMPS.map(([cle, libelle]) => [cle, libelle]));

export function blocQuotaEditeur() {
  if (!(etat.moi && etat.moi.plateforme) || !etat.store.quotaIaOrganisations) return null;
  const corps = h("div", { "aria-live": "polite" });
  const section = h("section", { class: "st-bloc as-quotas-editeur", "aria-labelledby": "as-quotas-titre" }, h("h2", { class: "st-titre", id: "as-quotas-titre" }, tr("Quotas IA des organisations")), h("p", { class: "aide" }, tr("Visible par l'éditeur du logiciel seulement. Chaque agence ne voit que son pourcentage, jamais un montant.")), corps);

  async function charger() {
    vider(corps).append(squelette({ tuiles: 0, graphique: false }));
    try {
      const [liste, fournisseur, journal] = await Promise.all([etat.store.quotaIaOrganisations(), etat.store.quotaIaFournisseur ? etat.store.quotaIaFournisseur().catch(() => null) : null, etat.store.quotaIaJournal ? etat.store.quotaIaJournal({ limite: 20 }) : []]);
      if (liste === null) return void vider(corps).append(h("p", { class: "aide" }, tr("Les quotas par organisation s'installent avec la mise à jour 231 de la base.")));
      const lignes = lignesEditeur(liste);
      const noms = Object.fromEntries(lignes.map((l) => [l.id, l.nom]));
      // Un nœud absent (pas d'alerte, aucune organisation) ne s'écrit pas : append(null) écrirait « null ».
      vider(corps).append(...[alerteFournisseur(fournisseur), tableau(lignes), formulaire(lignes), historique(journal || [], noms)].filter(Boolean));
    } catch (err) {
      vider(corps).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire les quotas : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
    }
  }

  // Seul endroit où le nom du fournisseur apparaît : l'éditeur recharge ce crédit chez lui (exception G1 inscrite).
  function alerteFournisseur(f) {
    if (!f || !f.credit_epuise_le) return null;
    const quand = new Date(f.credit_epuise_le);
    return h("div", { class: "bandeau-credit atteint", role: "alert" }, h("span", null, tr("Crédit du fournisseur d'IA épuisé depuis le {quand}. Chaque appel est refusé, dans toutes les organisations. À recharger dans la console Anthropic.", { quand: `${formatDate(quand.toISOString().slice(0, 10))} ${quand.toLocaleTimeString(localeActive(), { hour: "2-digit", minute: "2-digit" })}` }))); // code-en-dur: le seul écran de l'éditeur qui nomme le fournisseur, pour recharger son crédit (exception G1 du lot L9)
  }

  function tableau(lignes) {
    const langue = localeActive().startsWith("en") ? "en" : "fr";
    return tableauTrie({
      colonnes: [
        { cle: "nom", titre: N_("Organisation"), rendu: (l) => h("span", null, l.nom, l.editrice ? h("span", { class: "aide" }, ` · ${tr("éditrice")}`) : null) },
        { cle: "cout", titre: N_("Dépense du mois"), num: true, rendu: (l) => montant(l.cout) },
        { cle: "plafond", titre: N_("Plafond"), num: true, rendu: (l) => montant(l.plafond) },
        { cle: "pct", titre: N_("Utilisé"), num: true, valeur: (l) => l.pct ?? -1, rendu: (l) => (l.pct === null ? "—" : `${l.pct} %`) },
        { cle: "demandes", titre: N_("Demandes"), num: true },
        { cle: "niveau", titre: N_("État"), rendu: (l) => h("span", { class: l.niveau === "atteint" || l.niveau === "non_regle" ? "as-limite" : "" }, tr(NIVEAUX[l.niveau])) },
        { cle: "reprise", titre: N_("Remise à zéro"), rendu: (l) => dateReprise(l.reprise, langue) },
      ],
      lignes,
      vide: tr("Aucune organisation."),
      classe: "as-table",
    });
  }

  function formulaire(lignes) {
    if (!lignes.length) return null;
    const CHAMPS = champsConnus(lignes[0].limites);
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const choix = h("select", { id: "as-quota-org", onchange: () => remplir() }, lignes.map((l) => h("option", { value: l.id }, l.nom)));
    const champs = Object.fromEntries(CHAMPS.map(([cle, , pas, mode]) => [cle, h("input", { id: `as-quota-${cle}`, type: "number", min: "0", step: pas, inputmode: mode })]));
    const actuelle = () => lignes.find((l) => l.id === choix.value) || lignes[0];
    const avant = (l) => ({ ia_plafond_mois: l.plafond, ia_seuil_alerte_pct: l.regle ? l.seuil : null, ...l.limites });
    function remplir() {
      const a = avant(actuelle());
      for (const [cle] of CHAMPS) champs[cle].value = a[cle] === null || a[cle] === undefined ? "" : String(a[cle]);
      erreur.textContent = "";
    }
    remplir();
    const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
    return h(
      "form",
      {
        class: "as-plafond",
        onsubmit: async (e) => {
          e.preventDefault();
          const l = actuelle();
          const r = reglageDepuisFormulaire(Object.fromEntries(CHAMPS.map(([cle]) => [cle, champs[cle].value])), avant(l));
          if (r.erreur) return void (erreur.textContent = tr(r.erreur));
          if (!Object.keys(r.reglage).length) return void (erreur.textContent = tr("Rien n'a changé."));
          bouton.disabled = true;
          try {
            await etat.store.reglerQuotaOrganisation(l.id, r.reglage);
            toast(tr("Quota de {nom} enregistré.", { nom: l.nom }));
            charger();
          } catch (err) {
            erreur.textContent = err.message;
          } finally {
            bouton.disabled = false;
          }
        },
      },
      h("div", { class: "champ pleine-largeur" }, h("label", { for: "as-quota-org" }, tr("Organisation")), choix),
      CHAMPS.map(([cle, libelle]) => h("div", { class: "champ" }, h("label", { for: `as-quota-${cle}` }, tr(libelle)), champs[cle])),
      h("p", { class: "aide pleine-largeur" }, tr("Une limite laissée vide garde la valeur du serveur. Un plafond à 0 arrête l'IA de l'organisation.")),
      bouton,
      erreur
    );
  }

  function historique(journal, noms) {
    if (!journal.length) return h("p", { class: "vide-court" }, tr("Aucun réglage de quota pour l'instant."));
    const changements = (j) =>
      CHAMPS.filter(([cle]) => !j.avant || (j.avant || {})[cle] !== (j.apres || {})[cle])
        .filter(([cle]) => (j.apres || {})[cle] !== undefined)
        .map(([cle]) => `${tr(NOMS_CHAMPS[cle])} ${j.avant && j.avant[cle] !== null && j.avant[cle] !== undefined ? j.avant[cle] : "—"} → ${j.apres[cle] ?? "—"}`)
        .join(" · ");
    return h(
      "details",
      { class: "st-defs" },
      h("summary", null, pluriel(journal.length, N_("{n} dernier réglage"), N_("{n} derniers réglages"))),
      h("ul", { class: "as-derniers" }, journal.map((j) => h("li", null, h("span", { class: "as-quand" }, formatDate(String(j.le).slice(0, 10))), ` ${noms[j.organisation_id] || ""} · ${changements(j) || tr("reprise")}`)))
    );
  }

  charger();
  section.recharger = charger;
  return section;
}
