// Fiduciaire : les boutons qui règlent un motif « sans facture » (retour de Jérémy du 02.12.2026). Un par motif, jamais un motif sans
// action : « Noter le paiement du prestataire » ouvre la fenêtre « Payer » du service (paiements partenaires, migrations 236 et 255), les autres
// mènent à l'écran qui règle le manque. La logique est dans fiduciaire-actions-calc.mjs. Servi par les relevés et par « Revoir le calcul ».
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h } from "../ui.mjs";
import { ligneAPayer } from "../paiements-partenaire-calc.mjs";
import { actionsManque, avecMotifSortie } from "../fiduciaire-actions-calc.mjs";
import { boutonPayer, voitAPayer, peutPayer, netAvecSortie, chargerSortisBanque, texteSortieEnAttente, banqueVisible } from "./paiement-partenaire.mjs";
import { lireAdresse, adresseCompta } from "../comptabilite-calc.mjs";
import { tr } from "../i18n.mjs";

// Une ligne de relevé, complétée du motif « une sortie en banque attend » quand l'écran en voit une sur le net de ce service.
export function avecSortieEnAttente(l, cx = contexteEntreprise()) {
  const r = l && voitAPayer(cx) ? (cx.db.reservations || []).find((x) => x.id === l.reservation_id) || null : null;
  const ligne = r ? ligneAPayer(r, netAvecSortie(r)) : null;
  return ligne ? avecMotifSortie(l, ligne.sortiBanque > 0 && !ligne.perime) : l;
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
      { dossierId: r ? r.dossier_id : null, nets, ecrit: peutPayer(cx), reste: ligne ? Math.max(ligne.reste, ligne.aNoter) : null, banque: banqueVisible(), sortiBanque: ligne ? ligne.sortiBanque : 0, sortiLe: ligne ? ligne.sortiLe : null, aNoter: ligne ? ligne.aNoter : 0, question: !!(ligne && ligne.question) }
    );
    // Sortie en banque qui dépasserait le net prévu : aucun geste de paiement possible ici, le net prévu se corrige dans le dossier.
    // Ligne d'avant un paiement que la Banque vient de noter : rien à corriger, le dossier la relit.
    // Ce repli ne double pas le lien « Corriger le net prévu » que le motif « payé en partie » apporte déjà.
    const corriger = r ? `#/dossier/${r.dossier_id}?services=1` : null;
    const repli = () => (ligne && ligne.perime ? h("a", { class: "bouton secondaire petit", href: vers(`#/dossier/${r.dossier_id}?apayer=1`) }, tr("Voir le service dans le dossier")) : corriger && !actions.some((x) => x.href === corriger) ? h("a", { class: "bouton secondaire petit", href: vers(corriger) }, tr("Corriger le net prévu")) : null);
    // Les réponses « Oui » et « Non » ne se lisent pas sans leur question.
    const question = ligne && ligne.question ? h("p", { class: "fid-question" }, texteSortieEnAttente(ligne)) : null;
    return actions.map((a) => (a.type === "payer" ? [question, boutonPayer(ligne, { apres, libelle: tr(a.libelle) }) || repli()] : h("a", { class: "bouton secondaire petit", href: adresse(a.href) }, tr(a.libelle)))).flat(2).filter(Boolean);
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
