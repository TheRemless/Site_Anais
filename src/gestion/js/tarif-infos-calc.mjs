// Ce qu'un tarif dit à la saisie, en mots : ses âges (enfant, gratuit), ses périodes et ses paliers. Logique pure (node --test).
import { tr, pluriel, N_, langueActive } from "./i18n.mjs";
import { nombrePrix, saisonsDe, paliersDe, tarifApplicable } from "./prix-calc.mjs";

// ---- Âges -----------------------------------------------------------------------------------------------------------------------
// `details.ages` d'un tarif, `regles.ages` d'un partenaire : { enfant_max, gratuit_sous }. Le tarif passe devant, clé par clé.
export const AGE_MAX = 25;
export function agesDuTarif(tarif, partenaire = null) {
  const a = ((tarif && tarif.details) || {}).ages || {};
  const b = ((partenaire && partenaire.regles) || {}).ages || {};
  const lire = (k) => nombrePrix(a[k]) ?? nombrePrix(b[k]);
  return { enfant_max: lire("enfant_max"), gratuit_sous: lire("gratuit_sous") };
}
// « Enfant jusqu'à 11 ans, gratuit en dessous de 4 ans », ou "" quand rien n'est dit.
export function texteAges(ages = {}) {
  const t = [
    ages.enfant_max !== null && ages.enfant_max !== undefined ? tr("enfant jusqu'à {age} ans", { age: ages.enfant_max }) : "",
    ages.gratuit_sous ? tr("gratuit en dessous de {age} ans", { age: ages.gratuit_sous }) : "",
  ].filter(Boolean).join(", ");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}
// Deux âges saisis (textes) : { valeurs: { enfant_max, gratuit_sous } | null, erreur: "" | "age" | "ordre" }.
export function lireAges(enfantMax, gratuitSous) {
  const lire = (v) => {
    const t = String(v ?? "").trim();
    if (!t) return null;
    return /^\d{1,2}$/.test(t) && Number(t) <= AGE_MAX ? Number(t) : NaN;
  };
  const e = lire(enfantMax);
  const g = lire(gratuitSous);
  if (Number.isNaN(e) || Number.isNaN(g)) return { valeurs: null, erreur: "age" };
  if (e !== null && g !== null && g > e) return { valeurs: null, erreur: "ordre" };
  const valeurs = { ...(e !== null ? { enfant_max: e } : {}), ...(g !== null ? { gratuit_sous: g } : {}) };
  return { valeurs: Object.keys(valeurs).length ? valeurs : null, erreur: "" };
}

// ---- Périodes -------------------------------------------------------------------------------------------------------------------
const jourTexte = (iso, avecAnnee) => new Intl.DateTimeFormat(langueActive() === "en" ? "en-GB" : "fr-CH", { day: "numeric", month: "short", ...(avecAnnee ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export function datesDePeriode(s) {
  if (!s || !s.du || !s.au) return "";
  if (s.annuel) return tr("{du} au {au}, chaque année", { du: jourTexte(`2000-${s.du.slice(-5)}`), au: jourTexte(`2000-${s.au.slice(-5)}`) });
  return tr("{du} au {au}", { du: jourTexte(s.du, true), au: jourTexte(s.au, true) });
}
export const nomDePeriode = (s) => (s && s.nom) || datesDePeriode(s);

// Ce qui s'applique à un tarif à une date, en une courte mention : « Haute saison », « à partir de 6 personnes », ou "".
export function mentionDuJour(tarif, quand = {}) {
  const a = tarifApplicable((tarif && tarif.tarif_brut) || tarif, quand);
  return [a.saison ? nomDePeriode(a.saison) : "", a.palier ? pluriel(a.palier.de, N_("à partir de {n} personne"), N_("à partir de {n} personnes")) : ""].filter(Boolean).join(", ");
}
export const aDesPeriodes = (tarif) => saisonsDe(tarif).length > 0;
// « 2 périodes, prix selon le groupe » sous un tarif des listes, ou "".
export function resumeVariantes(tarif) {
  const n = saisonsDe(tarif).length;
  const groupe = paliersDe(tarif && tarif.details).length > 0 || saisonsDe(tarif).some((s) => paliersDe(s).length);
  return [n ? pluriel(n, N_("{n} période"), N_("{n} périodes")) : "", groupe ? tr("prix selon le groupe") : ""].filter(Boolean).join(", ");
}
