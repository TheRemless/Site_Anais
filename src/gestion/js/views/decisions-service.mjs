// Les quatre listes d'un service d'une carte de l'Assistant (lot D) : partenaire, mode de règlement, modèle de voucher, sens du trajet. Le
// même bloc sur la carte et dans la fiche « Vérifier avant » : ce qui est affiché est ce qui est écrit (decisions-service-calc.mjs).
import { h } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { prestataires } from "../apporteurs-calc.mjs";
import { TITRES_VOUCHER, SANS_VOUCHER } from "../operations-calc.mjs";
import { MODELES_CARTE, REGLEMENTS } from "../decisions-champs.mjs";

export const LIBELLES_REGLEMENT = { sur_place: N_("Payé sur place"), nous: N_("Payé chez nous") };
export const LIBELLES_SENS = { aller_simple: N_("Aller simple"), aller_retour: N_("Aller-retour"), retour_depart: N_("Retour au point de départ") };
export const libelleModele = (m) => (m === SANS_VOUCHER ? tr("Pas de voucher") : TITRES_VOUCHER[m] || "");

// La liste des partenaires proposés : les prestataires actifs de l'entreprise du service, plus celui déjà choisi (même masqué).
export const partenairesProposes = (partenaires = [], garde = null) =>
  prestataires(partenaires).filter((p) => p.actif !== false || p.id === garde).sort((a, b) => String(a.nom).localeCompare(String(b.nom)));

// Une ligne de texte pour une carte décidée : « Mr X · Payé sur place · Activity & Tour Voucher · Aller-retour ».
export function resumeDecisions(v, { partenaires = [], voirPartenaires = false } = {}) {
  const p = voirPartenaires && v.partenaire_id ? partenaires.find((x) => x.id === v.partenaire_id) : null;
  return [p && p.nom, tr(LIBELLES_REGLEMENT[v.reglement]), v.modele_voucher ? libelleModele(v.modele_voucher) : "", v.sens && v.sens !== "aller_simple" ? tr(LIBELLES_SENS[v.sens]) : ""].filter(Boolean).join(" · ");
}

// `v` : valeursService(...). `prefixe` : identifiant unique des champs. `surChoix(cle, valeur)`. `libelle` : le nom du service, pour l'aide à
// la lecture. `voirPartenaires` : le droit de lire les partenaires (sans lui, aucune liste de noms).
export function blocDecisions({ v, prefixe, libelle = "", partenaires = [], voirPartenaires = false, surChoix, aide = "" }) {
  const liste = (cle, nom, options, valeur) => {
    const id = `${prefixe}-${cle}`;
    const s = h("select", { id, "data-decision": cle, "aria-label": libelle ? `${nom} : ${libelle}` : nom, onchange: () => surChoix(cle, s.value) }, options.map(([val, texte]) => h("option", { value: val }, texte)));
    s.value = valeur;
    return h("label", { class: cle === "partenaire_id" || cle === "modele_voucher" ? "decision large" : "decision" }, h("span", null, nom), s);
  };
  const champs = [
    voirPartenaires ? liste("partenaire_id", tr("Partenaire"), [["", tr("Sans partenaire")], ...partenairesProposes(partenaires, v.partenaire_id).map((p) => [p.id, p.nom])], v.partenaire_id || "") : null,
    v.reglement_fixe
      ? h("div", { class: "decision" }, h("span", null, tr("Règlement")), h("p", { class: "decision-fixe" }, tr("Payé au chauffeur")))
      : liste("reglement", tr("Règlement"), REGLEMENTS.map((x) => [x, tr(LIBELLES_REGLEMENT[x])]), v.reglement),
    v.modele_voucher ? liste("modele_voucher", tr("Voucher"), MODELES_CARTE.map((m) => [m, libelleModele(m)]), v.modele_voucher) : null,
    v.sens_possibles.length ? liste("sens", tr("Sens du trajet"), v.sens_possibles.map((x) => [x, tr(LIBELLES_SENS[x])]), v.sens) : null,
  ];
  return h("div", { class: "decisions" }, champs, aide ? h("p", { class: "aide pleine-largeur" }, aide) : null);
}
