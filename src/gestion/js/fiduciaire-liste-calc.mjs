// Recherche et tri des factures émises (07.12.2026), à part de fiduciaire-calc.mjs : ce fichier-là est dans le premier écran, celui-ci arrive avec l'écran
// Fiduciaire. Le filtre d'entreprise, de mois et d'envoi reste celui de filtrerFactures.
import { filtrerFactures } from "./fiduciaire-calc.mjs";

const sansAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Comparaison pour le tri : nombres comme des nombres, textes à la française (accents et chiffres justes), vides à la fin.
const estVide = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
const comparerPourTri = (a, b) => {
  const vide = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
  if (vide(a) && vide(b)) return 0;
  if (vide(a)) return 1;
  if (vide(b)) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "fr", { numeric: true, sensitivity: "base" });
};

// Entreprise, mois, envoi (filtrerFactures) puis recherche par numéro, destinataire, date ou libellé (sans accents, mots dans le désordre).
export function rechercherFactures(liste, filtres = {}) {
  const { recherche = "", ...autres } = filtres;
  const mots = sansAccents(recherche).split(/\s+/).filter(Boolean);
  const base = filtrerFactures(liste, autres);
  if (!mots.length) return base;
  return base.filter((f) => {
    const texte = sansAccents([f.numero, f.destinataire && f.destinataire.nom, f.date_facture, f.libelle].filter(Boolean).join(" "));
    return mots.every((m) => texte.includes(m));
  });
}

// Le tri des factures affichées : « date », « numero », « destinataire » ou « montant » ; `sens` 1 croissant, -1 décroissant ; sans clé, l'ordre d'origine.
const VALEUR_TRI = { date: (f) => f.date_facture || "", numero: (f) => f.numero || "", destinataire: (f) => (f.destinataire && f.destinataire.nom) || "", montant: (f) => Number(f.montant) || 0 };
export function trierFactures(liste, { cle = "", sens = 1 } = {}) {
  const valeur = VALEUR_TRI[cle];
  if (!valeur) return liste.slice();
  // Les valeurs vides restent à la fin dans les deux sens (une facture sans date ne passe pas en tête en « décroissant »).
  return liste.map((f, i) => ({ f, i, v: valeur(f) })).sort((a, b) => (estVide(a.v) || estVide(b.v) ? Number(estVide(a.v)) - Number(estVide(b.v)) : comparerPourTri(a.v, b.v) * sens) || a.i - b.i).map((x) => x.f);
}
