// La seule lecture d'un montant tapé (06.12.2026). Un champ numérique lisait « 1.800 » comme 1,8 : le point des milliers s'enregistrait
// comme une virgule. Le texte est lu ici, de la même façon sur tous les appareils et dans toutes les langues :
//   - des espaces ou des apostrophes séparent les milliers : « 1 800 », « 1'800.50 » ;
//   - un point ou une virgule suivis de trois chiffres séparent les milliers : « 1.800 », « 1,800 », « 1.234.567 » ;
//   - suivis d'un ou deux chiffres, ils séparent les centimes : « 12.50 », « 12,5 », « 1.800,50 », « 1,800.50 ».
// Ce qui peut se lire de deux façons est refusé avec sa raison, jamais deviné. Les montants de la base sont des numeric(12, 2).
export const MONTANT_MAX = 9999999999.99;

const ENTIER = /^\d+$/;
const CENTIMES = /^\d+[.,]\d{1,2}$/;
const MILLIERS = /^[1-9]\d{0,2}([.,])\d{3}(\1\d{3})*$/;
const POINT_PUIS_VIRGULE = /^[1-9]\d{0,2}(\.\d{3})+,\d{1,2}$/;
const VIRGULE_PUIS_POINT = /^[1-9]\d{0,2}(,\d{3})+\.\d{1,2}$/;
const GROUPES = /^[1-9]\d{0,2}('\d{3})+([.,]\d{1,2})?$/;
const TROP_DE_DECIMALES = /^\d+[.,]\d{4,}$/;

// Le texte réécrit « 1234.56 », ou null quand sa forme ne dit pas un seul nombre.
function normal(t) {
  if (t.includes("'")) return GROUPES.test(t) ? t.replace(/'/g, "").replace(",", ".") : null;
  if (ENTIER.test(t)) return t;
  if (CENTIMES.test(t)) return t.replace(",", ".");
  if (MILLIERS.test(t)) return t.replace(/[.,]/g, "");
  if (POINT_PUIS_VIRGULE.test(t)) return t.replace(/\./g, "").replace(",", ".");
  if (VIRGULE_PUIS_POINT.test(t)) return t.replace(/,/g, "");
  return null;
}

// Rend { valeur } (zéro compris : l'appelant dit s'il l'accepte) ou { erreur } : "vide", "negatif", "illisible", "ambigu",
// "decimales" (plus de deux) ou "trop_grand". `signe` : un moins devant est permis (une ligne d'avoir dans l'éditeur).
export function lireMontant(texte, { signe = false } = {}) {
  const brut = String(texte ?? "").trim();
  if (!brut) return { erreur: "vide" };
  if (/^[-−–]/.test(brut)) {
    if (!signe || /^.\s*[-−–]/.test(brut)) return { erreur: "negatif" };
    const reste = lireMontant(brut.slice(1));
    // Un signe seul n'est pas un champ vide : il ne se laisse pas passer à l'envoi.
    return reste.erreur ? (reste.erreur === "vide" ? { erreur: "illisible" } : reste) : { valeur: 0 - reste.valeur };
  }
  const t = brut.replace(/[\s’ʼ′]/g, "'");
  if (!/^[\d.,']+$/.test(t)) return { erreur: "illisible" };
  if (TROP_DE_DECIMALES.test(t)) return { erreur: "decimales" };
  const n = normal(t);
  if (n === null) return { erreur: "ambigu" };
  const valeur = Number(n);
  return valeur > MONTANT_MAX ? { erreur: "trop_grand" } : { valeur };
}

// La date d'un paiement : obligatoire, jamais dans le futur (la règle du paiement partenaire, paiements-partenaire-calc.mjs).
// `ajd` : le jour dans le fuseau de l'organisation. Rend "date", "futur" ou null.
export function erreurDatePaiement(date, ajd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return "date";
  return ajd && date > ajd ? "futur" : null;
}
