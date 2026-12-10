// Les champs d'une procédure (titre, quand l'utiliser, texte), les mêmes dans l'écran #/procedures et sur la carte de l'Assistant, avec les
// refus dits avant l'envoi (procedures-calc.mjs, les mêmes que la base).
import { h } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { CORPS_MAX, QUAND_MAX, TITRE_MAX, validerProcedure } from "../procedures-calc.mjs";

export const MESSAGES_PROCEDURE = {
  titre_court: N_("Donnez un titre."),
  titre_long: N_("Le titre est trop long."),
  quand_court: N_("Dites en une ligne quand l'utiliser."),
  quand_long: N_("La ligne « Quand l'utiliser » est trop longue."),
  corps_court: N_("Écrivez le texte de la procédure."),
  corps_long: N_("Le texte est trop long : raccourcissez-le ou faites deux procédures."),
  coordonnees: N_("Retirez le numéro de compte ou de téléphone : les contacts vont dans la fiche du partenaire."),
  identifiant: N_("Une procédure ne garde jamais de mot de passe, d'IBAN ni de jeton."),
  montant_interne: N_("Retirez le net ou la commission chiffrés : la procédure est lue par toute l'équipe."),
  titre_existe: N_("Une procédure porte déjà ce titre."),
  trop_actives: N_("Trop de procédures actives : désactivez-en une d'abord."),
  plein: N_("Trop de procédures : supprimez-en une d'abord."),
  changee: N_("Cette procédure a été modifiée entre-temps : rouvrez-la avant de la corriger."),
  non_permise: N_("Seule une administratrice peut changer les procédures."),
};
// Le message d'une erreur de la base ou de la démonstration.
export function messageProcedure(err) {
  const m = String((err && err.message) || err || "");
  const r = (/procedure_refusee:([a-z_]+)/.exec(m) || [])[1];
  if (r && MESSAGES_PROCEDURE[r]) return tr(MESSAGES_PROCEDURE[r]);
  if (/agent_procedures_titre|duplicate key/i.test(m)) return tr(MESSAGES_PROCEDURE.titre_existe);
  if (/procedure_non_permise|row-level security|permission denied/i.test(m)) return tr(MESSAGES_PROCEDURE.non_permise);
  return tr("Impossible d'enregistrer : {message}", { message: m });
}

// `saisis` : ce que la personne a déjà retouché (carte de l'Assistant, qui se redessine) ; `noter(champ, valeur)` le garde.
export function champsProcedure(cle, valeurs = {}, { saisis = null, noter = null } = {}) {
  const val = (champ) => (saisis && saisis(champ) !== undefined ? saisis(champ) : valeurs[champ] || "");
  const erreur = h("p", { class: "erreur-form", role: "alert", hidden: true });
  const champ = (nom, libelle, max, rows = 0) => {
    const id = `proc-${cle}-${nom}`;
    const el = rows ? h("textarea", { id, rows, maxlength: max, class: "mem-zone" }) : h("input", { id, type: "text", maxlength: max });
    el.value = val(nom);
    const compte = h("small", { class: "mem-compte" });
    const maj = () => (compte.textContent = tr("{n} sur {max} caractères", { n: el.value.length, max }));
    el.addEventListener("input", () => {
      maj();
      erreur.hidden = true;
      if (noter) noter(nom, el.value);
    });
    maj();
    return { el, bloc: h("div", { class: "champ mem-champ" }, h("label", { for: id }, libelle), el, compte) };
  };
  const champs = { titre: champ("titre", tr("Titre"), TITRE_MAX), quand: champ("quand", tr("Quand l'utiliser (une ligne)"), QUAND_MAX), corps: champ("corps", tr("Texte de la procédure"), CORPS_MAX, 8) };
  const dire = (msg) => ((erreur.textContent = msg), (erreur.hidden = false));
  const verifier = () => {
    const p = validerProcedure({ titre: champs.titre.el.value, quand: champs.quand.el.value, corps: champs.corps.el.value });
    if (!p.erreur) return p;
    dire(tr(MESSAGES_PROCEDURE[p.erreur]));
    champs[p.champ].el.focus();
    return null;
  };
  return { bloc: h("div", { class: "proc-champs" }, champs.titre.bloc, champs.quand.bloc, champs.corps.bloc, erreur), verifier, dire };
}
