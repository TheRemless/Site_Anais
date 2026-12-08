// Fiduciaire : les boutons qui règlent un motif « sans facture » (retour de Jérémy du 02.12.2026). Un par motif, jamais un motif sans
// action : « Noter le paiement du prestataire » ouvre la fenêtre « Payer » du service (paiements partenaires, migrations 236 et 255), les autres
// mènent à l'écran qui règle le manque. La logique est dans fiduciaire-actions-calc.mjs. Servi par les relevés et par « Revoir le calcul ».
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, champ, modal, toast } from "../ui.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusSaisie } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { etat, actualiserNets } from "../etat.mjs";
import { ligneAPayer } from "../paiements-partenaire-calc.mjs";
import { actionsManque, avecMotifSortie } from "../fiduciaire-actions-calc.mjs";
import { venteConvertieValable } from "../devise-paiements-calc.mjs";
import { boutonPayer, voitAPayer, peutPayer, netAvecSortie, chargerSortisBanque, texteSortieEnAttente, banqueVisible } from "./paiement-partenaire.mjs";
import { lireAdresse, adresseCompta } from "../comptabilite-calc.mjs";
import { tr } from "../i18n.mjs";

// Une ligne de relevé, complétée du motif « une sortie en banque attend » quand l'écran en voit une sur le net de ce service.
export function avecSortieEnAttente(l, cx = contexteEntreprise()) {
  const r = l && voitAPayer(cx) ? (cx.db.reservations || []).find((x) => x.id === l.reservation_id) || null : null;
  const ligne = r ? ligneAPayer(r, netAvecSortie(r)) : null;
  return ligne ? avecMotifSortie(l, ligne.sortiBanque > 0 && !ligne.perime) : l;
}

// Le prix de vente d'un dossier en devise étrangère, dans la devise de l'entreprise (migration 285). Sert aussi à le corriger : `vu` est
// ce qui était noté à l'ouverture, la base refuse si quelqu'un l'a changé entre-temps. Champ vidé puis enregistré : le prix est retiré.
export function noterPrixConverti(reservationId, { cx = contexteEntreprise(), apres = () => {} } = {}) {
  const r = (cx.db.reservations || []).find((x) => x.id === reservationId);
  if (!r) return toast(tr("Service introuvable : rechargez la page."), true);
  const d = cx.dossierDe(r.dossier_id) || {};
  const entreprise = cx.reglages().devise;
  const lu = cx.netReservation(r) || {};
  const vu = lu.vente_convertie === null || lu.vente_convertie === undefined ? null : Number(lu.vente_convertie);
  // Saisi pour un autre prix ou une autre devise : le champ repart vide, il faut le redire.
  const perime = vu !== null && venteConvertieValable(lu, { vente: r.montant_vente, devise: d.devise }) === null;
  const entree = entreeMontant({ id: "fid-converti", value: perime ? "" : vu ?? "" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
  let fermer = () => {};
  const form = h(
    "form",
    {
      class: "modal-corps",
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const saisi = lireMontant(entree.value);
        if (saisi.erreur && !(saisi.erreur === "vide" && vu !== null && !perime)) return refuserMontant(entree, saisi.erreur === "vide" ? tr("Le montant manque.") : refusSaisie(entree.value, saisi.erreur));
        const montant = saisi.erreur ? null : saisi.valeur;
        if (montant !== null && !(montant > 0)) return refuserMontant(entree, tr("Un montant supérieur à zéro."));
        bouton.disabled = true;
        try {
          await etat.store.fiduciaireVenteConvertie(reservationId, montant, vu);
          await actualiserNets(reservationId);
          fermer();
          toast(montant === null ? tr("Prix converti retiré.") : tr("Prix converti noté : {montant}.", { montant: cx.formatMontant(montant) }));
          apres();
        } catch (err) {
          bouton.disabled = false;
          toast(err.message, true);
        }
      },
    },
    h("p", null, [r.libelle, d.ref].filter(Boolean).join(" · ")),
    h("p", { class: "aide" }, tr("Vendu {montant}. Les nets sont en {devise} : notez ce que ce service a rapporté en {devise}, remise déduite, au taux de l'encaissement.", { montant: cx.formatMontant(r.montant_vente, d.devise), devise: entreprise })),
    perime ? h("p", { class: "avertissement" }, tr("Le prix de vente a changé depuis la dernière saisie ({montant}) : notez-le de nouveau.", { montant: cx.formatMontant(vu) })) : null,
    champ(tr("Prix de vente en {devise}", { devise: entreprise }), entree, vu !== null && !perime ? tr("Videz le champ pour retirer ce prix.") : undefined),
    h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)
  );
  fermer = modal(tr("Prix de vente en {devise}", { devise: entreprise }), form);
  montrerCompris(entree, () => entreprise, lireMontant);
}

// `l` : une ligne du module Fiduciaire ({ reservation_id, manque, date_service }). `apres` : relire l'écran après un paiement noté.
// `cx` : l'entreprise de la ligne ; `vers` : pose le retour quand l'écran Comptabilité ouvre une fiche.
// Rend null quand la ligne n'a ni motif ni signal. Les sorties en banque arrivent après le premier dessin : les boutons se redessinent
// alors SUR PLACE. `apres` n'est jamais appelé pour cela : dans « Revoir le calcul » il ferme la fenêtre, qui se refermait toute seule.
export function boutonsManque(l, { apres = () => {}, cx = contexteEntreprise(), vers = (adresse) => adresse } = {}) {
  if (!l || (!(l.manque || []).length && !l.signal)) return null;
  const r = (cx.db.reservations || []).find((x) => x.id === l.reservation_id) || null;
  const nets = voitAPayer(cx);
  // Un motif peut mener à un autre onglet de la Comptabilité : il s'ouvre sur l'entreprise de la ligne, pas sur celle du menu. Une fiche s'ouvre par `vers`.
  const adresse = (href) => {
    const x = lireAdresse(href);
    if (!x.ancienne) return vers(href);
    const mois = x.mois || String(l.date_service || (r && r.date_service) || "").slice(0, 7);
    return mois ? adresseCompta({ mois, onglet: x.onglet, entite: x.onglet === "banque" ? null : cx.id }) : href;
  };
  const dessiner = () => {
    const ligne = r && nets ? ligneAPayer(r, netAvecSortie(r)) : null;
    const actions = actionsManque(
      { reservation_id: l.reservation_id, manque: l.manque || [], signal: l.signal || null, date_service: l.date_service || (r && r.date_service) || "" },
      { dossierId: r ? r.dossier_id : null, nets, ecrit: peutPayer(cx), gere: cx.peut ? cx.peut("fiduciaire.gerer") : false, reste: ligne ? Math.max(ligne.reste, ligne.aNoter) : null, banque: banqueVisible(), sortiBanque: ligne ? ligne.sortiBanque : 0, sortiLe: ligne ? ligne.sortiLe : null, aNoter: ligne ? ligne.aNoter : 0, question: !!(ligne && ligne.question) }
    );
    // Sortie en banque qui dépasserait le net prévu : aucun geste de paiement possible ici, le net prévu se corrige dans le dossier.
    // Ligne d'avant un paiement que la Banque vient de noter : rien à corriger, le dossier la relit.
    // Ce repli ne double pas le lien « Corriger le net prévu » que le motif « payé en partie » apporte déjà.
    const corriger = r ? `#/dossier/${r.dossier_id}?services=1` : null;
    const repli = () => (ligne && ligne.perime ? h("a", { class: "bouton secondaire petit", href: vers(`#/dossier/${r.dossier_id}?apayer=1`) }, tr("Voir le service dans le dossier")) : corriger && !actions.some((x) => x.href === corriger) ? h("a", { class: "bouton secondaire petit", href: vers(corriger) }, tr("Corriger le net prévu")) : null);
    // Les réponses « Oui » et « Non » ne se lisent pas sans leur question.
    const question = ligne && ligne.question ? h("p", { class: "fid-question" }, texteSortieEnAttente(ligne)) : null;
    const un = (a) => {
      if (a.type === "payer") return [question, boutonPayer(ligne, { apres, libelle: tr(a.libelle) }) || repli()];
      if (a.type === "convertir") return h("button", { class: "bouton principal petit", type: "button", onclick: () => noterPrixConverti(l.reservation_id, { cx, apres }) }, tr(a.libelle));
      return h("a", { class: "bouton secondaire petit", href: adresse(a.href) }, tr(a.libelle));
    };
    return actions.map(un).flat(2).filter(Boolean);
  };
  const boite = h("div", { class: "fid-actions" });
  const remplir = () => {
    const noeuds = dessiner();
    boite.replaceChildren(...noeuds);
    boite.hidden = !noeuds.length;
  };
  remplir();
  if (nets) chargerSortisBanque(remplir, cx);
  return boite;
}
