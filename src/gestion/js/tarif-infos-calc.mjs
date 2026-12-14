// Ce qu'un tarif dit à la saisie, en mots : ses âges (enfant, gratuit), ses périodes et ses paliers. Logique pure (node --test).
import { tr, pluriel, N_, langueActive } from "./i18n.mjs";
import { nombrePrix, saisonsDe, paliersDe, tarifApplicable, joursDeSaison } from "./prix-calc.mjs";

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
// Une période annuelle de plus de six mois (184 jours : du 1er mai au 31 octobre passe) : souvent « Du » et « Au » inversés.
export const periodeTropLongue = (s) => !!(s && s.annuel && s.du && s.au) && joursDeSaison(s) > 184;
// Ce qu'une demande dit de la date d'un service : à préciser, passée, ou le prix de sa période. `offre` : l'offre du catalogue choisie.
export function alertesDeDate({ date = "", offre = null, personnes = null, aujourdhui = "" } = {}) {
  const tarif = offre && offre.source;
  if (!date) return [tr("Date à préciser."), ...(tarif && aDesPeriodes(tarif) ? [tr("Ce tarif change avec la saison : le prix montré est le prix habituel.")] : [])];
  const mention = offre && offre.genre === "prestation" && tarif ? mentionDuJour(tarif, { date, personnes }) : "";
  return [...(date < aujourdhui ? [tr("La date du service est passée.")] : []), ...(mention ? [tr("Prix : {mention}.", { mention })] : [])];
}
// « 2 périodes, prix selon le groupe » sous un tarif des listes, ou "".
export function resumeVariantes(tarif) {
  const n = saisonsDe(tarif).length;
  const groupe = paliersDe(tarif && tarif.details).length > 0 || saisonsDe(tarif).some((s) => paliersDe(s).length);
  return [n ? pluriel(n, N_("{n} période"), N_("{n} périodes")) : "", groupe ? tr("prix selon le groupe") : ""].filter(Boolean).join(", ");
}

// ---- Supplément -------------------------------------------------------------------------------------------------------------------
export const memesDates = (a, b) => !!a.annuel === !!b.annuel && a.du === b.du && a.au === b.au;
// Le tarif « par personne supplémentaire » reçoit les mêmes périodes que son tarif de base (`lignes` : ce que rend `lire().supplement`).
// Seules les périodes du tarif de base sont touchées. `nets` : la personne voit les nets (sinon ceux du supplément restent tels quels).
// Rend { saisons, netSaisons } à écrire, ou null quand rien ne change.
export function periodesDuSupplement(sup, netSup, lignes, departIds, { nets = true } = {}) {
  const avant = saisonsDe(sup).map((s) => ({ ...s }));
  const netsAvant = ((((netSup || {}).details || {}).saisons) || []).map((s) => ({ ...s }));
  let saisons = avant.map((s) => ({ ...s }));
  let netSaisons = netsAvant.map((s) => ({ ...s }));
  const trouver = (l) => saisons.find((s) => s.id === l.id) || saisons.find((s) => memesDates(s, l));
  const gardees = new Set(lignes.map((l) => l.id));
  // Une période retirée du tarif de base quitte aussi le supplément.
  for (const id of departIds) if (!gardees.has(id)) (saisons = saisons.filter((s) => s.id !== id)), (netSaisons = netSaisons.filter((s) => s.id !== id));
  for (const l of lignes) {
    let s = trouver(l);
    if (l.prix === null && l.net === null) {
      // Plus de supplément pour cette période : celle qu'on a vue dans la fiche, ou venue d'elle, s'en va.
      if (s && (l.avait || s.id === l.id)) {
        saisons = saisons.filter((y) => y !== s);
        netSaisons = netSaisons.filter((y) => y.id !== s.id);
      }
      continue;
    }
    if (!s) saisons.push((s = { id: l.id }));
    Object.assign(s, { ...(l.nom ? { nom: l.nom } : {}), du: l.du, au: l.au, annuel: l.annuel });
    if (l.prix === null) delete s.prix;
    else s.prix = l.prix;
    if (!nets) continue;
    netSaisons = netSaisons.filter((y) => y.id !== s.id);
    if (l.net !== null) netSaisons.push({ id: s.id, net: l.net });
  }
  const meme = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return meme(saisons, avant) && meme(netSaisons, netsAvant) ? null : { saisons, netSaisons };
}
