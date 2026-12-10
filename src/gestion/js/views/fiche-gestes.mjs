// Les gestes d'argent de la fiche dossier qui demandent un motif (refonte de la fiche, 06.12.2026) : retirer un paiement (il reste barré dans le dossier, avec son
// motif), le rétablir, « garder le reste » après une annulation ou un remboursement partiel, et revenir sur cette décision. Chaque geste écrit par une fonction de la base
// (migrations 265 et 266) qui relit l'état : si la fiche a bougé entre-temps, rien ne s'écrit et la phrase dit pourquoi.
import { etat, chargerDossier } from "../etat.mjs";
import { h, champ, modal, toast, erreurChamp } from "../ui.mjs";
import { formatMontant, formatDate } from "../calc.mjs";
import { tr, N_ } from "../i18n.mjs";
export { feuilleFiche } from "./fiche-feuille.mjs";

export const MOTIFS_RETRAIT = [N_("Saisi par erreur"), N_("Doublon"), N_("Annulé par la banque"), N_("Remboursé en dehors de l'outil")];
export const MOTIFS_GARDE = [N_("Frais d'annulation"), N_("Acompte non remboursable"), N_("Geste commercial du client"), N_("Pourboire")];

// Pourquoi un geste a été refusé, en une phrase (le motif de refus vient de la fonction de la base).
export function refusFiche(r) {
  switch (r && r.raison) {
    case "change": return tr("La fiche a changé depuis que vous l'avez ouverte : rien n'a été enregistré. Relisez-la puis recommencez.");
    case "change_document": return tr("La facture a changé depuis que vous l'avez ouverte : rien n'a été enregistré. Relisez-la puis recommencez.");
    case "deja": return tr("Un autre membre de l'équipe a déjà annulé ce service : rien n'a été enregistré.");
    case "pas_annule": return tr("Ce service n'est plus annulé : rien n'a été enregistré.");
    case "dossier_annule": return tr("Ce dossier est déjà annulé.");
    case "introuvable": return tr("Cette ligne n'existe plus : la fiche vient d'être mise à jour.");
    case "droit": return tr("Votre rôle ne permet pas ce geste.");
    case "motif": return tr("Indiquez le motif.");
    case "rien": return tr("Il n'y a plus rien à rembourser sur ce dossier.");
    case "banque": return tr("Ce paiement est rapproché d'une ligne de banque : rouvrez d'abord le mouvement dans Banque");
    case "prevenu": return tr("Le client a déjà été prévenu : l'annulation ne peut plus être défaite d'un geste. Rétablissez les services un à un.");
    case "vide": return tr("Rien à enregistrer.");
    default: return tr("Enregistrement impossible.");
  }
}
// Une migration pas encore jouée : la phrase le dit, plutôt qu'une erreur technique.
export const messageErreurFiche = (err) => (/^migration_\d+_manquante$/.test(err.message || "") ? tr("La base n'est pas à jour pour ce geste : la mise en ligne de la fiche n'est pas terminée.") : tr("Enregistrement impossible : {message}", { message: err.message }));

// Une fenêtre qui demande un motif, avec des suggestions. Rend le motif (texte) ou null si la personne renonce.
export function demanderMotif({ titre, resume = null, libelle = tr("Motif"), suggestions = [], bouton, danger = false }) {
  return new Promise((resolve) => {
    let rendu = null;
    const saisie = h("input", { id: "motif-saisie", type: "text", maxlength: "300", required: true, autocomplete: "off", oninput: () => erreurChamp(saisie, null) });
    const fermer = modal(
      titre,
      h(
        "form",
        {
          class: "modal-corps",
          novalidate: true,
          onsubmit: (e) => {
            e.preventDefault();
            if (!saisie.value.trim()) return erreurChamp(saisie, tr("Indiquez le motif.")), saisie.focus();
            rendu = saisie.value.trim();
            fermer();
          },
        },
        resume ? h("p", null, resume) : null,
        champ(libelle, saisie),
        suggestions.length ? h("div", { class: "fiche-suggestions", role: "group", "aria-label": tr("Motifs courants") }, suggestions.map((s) => h("button", { type: "button", class: "lien", onclick: () => { saisie.value = tr(s); erreurChamp(saisie, null); saisie.focus(); } }, tr(s)))) : null,
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: danger ? "danger" : "principal" }, bouton))
      ),
      { protege: false, ferme: () => resolve(rendu) }
    );
    saisie.focus();
  });
}

// Retirer un paiement : il quitte les totaux et reste dans le dossier, barré, avec son motif. Rend true quand c'est fait.
export async function retirerPaiement(p, { devise, apres = () => {} }) {
  const phrase = tr("Paiement de {montant} du {date}. Il ne compte plus dans les totaux et reste dans le dossier, barré, avec son motif.", { montant: formatMontant(p.montant, devise), date: formatDate(p.date) });
  const motif = await demanderMotif({ titre: tr("Retirer ce paiement"), resume: phrase, suggestions: MOTIFS_RETRAIT, bouton: tr("Retirer le paiement"), danger: true });
  if (!motif) return false;
  try {
    const r = await etat.store.paiementRetirer(p.id, motif, p.updated_at || null);
    if (!r.ok) {
      await chargerDossier(p.dossier_id);
      toast(refusFiche(r), true);
      apres();
      return false;
    }
    await chargerDossier(p.dossier_id);
    apres();
    toast(r.deja ? tr("Ce paiement était déjà retiré.") : tr("Paiement retiré."), false, r.retire ? { action: tr("Remettre le paiement"), faire: () => retablirPaiement(r.retire, { devise, apres }) } : {});
    return true;
  } catch (err) {
    toast(messageErreurFiche(err), true);
    return false;
  }
}

export async function retablirPaiement(retire, { apres = () => {} } = {}) {
  try {
    const r = await etat.store.paiementRetablir(retire.id);
    await chargerDossier(retire.dossier_id);
    if (!r.ok) toast(refusFiche(r), true);
    else toast(tr("Paiement rétabli."));
    apres();
    return !!r.ok;
  } catch (err) {
    toast(messageErreurFiche(err), true);
    return false;
  }
}

// « Garder le reste » : ce qui dépasse n'est pas rendu (frais d'annulation, acompte retenu). L'alerte « à rembourser » se ferme, aucun paiement n'est écrit.
export async function garderLeReste(dossier, aRembourser, { devise, apres = () => {} }) {
  const phrase = tr("Garder {montant} sur ce dossier : ils ne seront pas rendus au client. Le reçu ne change pas, l'alerte « à rembourser » se ferme.", { montant: formatMontant(aRembourser, devise) });
  const motif = await demanderMotif({ titre: tr("Garder le reste"), resume: phrase, suggestions: MOTIFS_GARDE, bouton: tr("Garder {montant}", { montant: formatMontant(aRembourser, devise) }) });
  if (!motif) return false;
  try {
    const r = await etat.store.resteGarder(dossier.id, motif, aRembourser);
    await chargerDossier(dossier.id);
    if (!r.ok) toast(refusFiche(r), true);
    else toast(tr("{montant} gardés : alerte fermée.", { montant: formatMontant(r.montant, devise) }), false, { action: tr("Revenir en arrière"), faire: () => rouvrirReste(dossier, { apres }) });
    apres();
    return !!r.ok;
  } catch (err) {
    toast(messageErreurFiche(err), true);
    return false;
  }
}

export async function rouvrirReste(dossier, { apres = () => {} } = {}) {
  try {
    const r = await etat.store.resteRouvrir(dossier.id);
    await chargerDossier(dossier.id);
    if (!r.ok) toast(refusFiche(r), true);
    else toast(tr("Décision reprise : l'alerte « à rembourser » revient si de l'argent dépasse encore."));
    apres();
    return !!r.ok;
  } catch (err) {
    toast(messageErreurFiche(err), true);
    return false;
  }
}
