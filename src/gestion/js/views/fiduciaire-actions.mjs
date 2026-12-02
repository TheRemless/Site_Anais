// Fiduciaire : les boutons qui règlent un motif « sans facture » (retour de Jérémy du 02.12.2026). Un par motif, jamais un motif sans
// action : « Noter le paiement du prestataire » ouvre la fenêtre « Payer » du service (paiements partenaires, migrations 236 et 255), les autres
// mènent à l'écran qui règle le manque. La logique est dans fiduciaire-actions-calc.mjs. Servi par les relevés et par « Revoir le calcul ».
import { etat, peut, moduleActif } from "../etat.mjs";
import { h } from "../ui.mjs";
import { ligneAPayer } from "../paiements-partenaire-calc.mjs";
import { actionsManque, avecMotifSortie } from "../fiduciaire-actions-calc.mjs";
import { boutonPayer, voitAPayer, peutPayer, netAvecSortie, chargerSortisBanque } from "./paiement-partenaire.mjs";
import { tr } from "../i18n.mjs";

// Une ligne de relevé, complétée du motif « une sortie en banque attend » quand l'écran en voit une sur le net de ce service.
export function avecSortieEnAttente(l) {
  const r = l && voitAPayer() ? (etat.db.reservations || []).find((x) => x.id === l.reservation_id) || null : null;
  return r ? avecMotifSortie(l, ligneAPayer(r, netAvecSortie(r)).sortiBanque > 0) : l;
}

// `l` : une ligne du module Fiduciaire ({ reservation_id, manque, date_service }). `apres` : relire l'écran après un paiement noté.
// Rend null quand aucun motif n'a d'action possible ici.
export function boutonsManque(l, { apres = () => {} } = {}) {
  if (!l || (!(l.manque || []).length && !l.signal)) return null;
  const r = (etat.db.reservations || []).find((x) => x.id === l.reservation_id) || null;
  const nets = voitAPayer();
  if (nets) chargerSortisBanque(apres);
  const ligne = r && nets ? ligneAPayer(r, netAvecSortie(r)) : null;
  const actions = actionsManque(
    { reservation_id: l.reservation_id, manque: l.manque || [], signal: l.signal || null, date_service: l.date_service || (r && r.date_service) || "" },
    { dossierId: r ? r.dossier_id : null, nets, ecrit: peutPayer(), reste: ligne ? Math.max(ligne.reste, ligne.aNoter) : null, banque: peut("banque.voir") && moduleActif("banque"), sortiBanque: ligne ? ligne.sortiBanque : 0, sortiLe: ligne ? ligne.sortiLe : null, aNoter: ligne ? ligne.aNoter : 0 }
  );
  if (!actions.length) return null;
  return h(
    "div",
    { class: "fid-actions" },
    actions.map((a) =>
      a.type === "payer"
        ? // Sortie en banque qui dépasserait le net prévu : aucun geste de paiement possible ici, le net prévu se corrige dans le dossier.
          boutonPayer(ligne, { apres, libelle: tr(a.libelle) }) || (r ? h("a", { class: "bouton secondaire petit", href: `#/dossier/${r.dossier_id}?services=1` }, tr("Corriger le net prévu")) : null)
        : h("a", { class: "bouton secondaire petit", href: a.href }, tr(a.libelle))
    )
  );
}
