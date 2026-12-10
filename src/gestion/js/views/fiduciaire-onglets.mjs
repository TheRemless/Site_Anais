// Les deux pages de la fiduciaire pour les responsables : les factures (une par service) et les relevés mensuels par partenaire.
// Sans la case « relevés » ou sans les droits, aucun onglet : l'écran reste celui d'avant.
import { etat, peut, reglages, voitToutDans } from "../etat.mjs";
import { h } from "../ui.mjs";
import { relevesAllumes, peutVoirReleves } from "../releves-calc.mjs";
import { tr } from "../i18n.mjs";

// Le service dans son dossier, depuis la fiduciaire (relecture R446-03) : la fiche amène à sa ligne et la met en évidence.
export const lienService = (r) => `#/dossier/${r.dossier_id}?service=${r.id}`;

export function ongletsFiduciaire(actif) {
  if (!peutVoirReleves(peut, { voitTout: voitToutDans(etat.entiteId), reglages: reglages() }) || !relevesAllumes(reglages())) return null;
  const lien = (id, href, libelle) => h("a", { href, "aria-current": actif === id ? "page" : null }, libelle);
  return h("nav", { class: "rel-onglets", "aria-label": tr("Fiduciaire") }, lien("factures", "#/fiduciaire", tr("Factures")), lien("releves", "#/fiduciaire/releves", tr("Relevés par partenaire")));
}
