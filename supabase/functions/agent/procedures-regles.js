// Les règles d'une procédure métier de l'Assistant (migration 310) : longueurs, limites et refus. Logique pure, sans dépendance.
// Ce fichier existe en deux exemplaires identiques : supabase/functions/agent/procedures-regles.js (fonction « agent ») et
// src/gestion/js/procedures-calc.mjs (écran et démonstration). Un test vérifie qu'ils sont identiques. Les refus sont les mêmes que
// procedure_refus (migration 310) : verif-procedures.mjs les compare phrase par phrase.

export const TITRE_MAX = 80;
export const QUAND_MAX = 160;
export const CORPS_MAX = 2000;
export const ACTIVES_MAX = 30;
export const TOTAL_MAX = 100;

const plat = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .replace(/[­​-‏‪-‮⁠-⁯﻿]/g, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const DATES = [/\d{4}-\d{2}-\d{2}/g, /\d{1,2}[./]\d{1,2}[./](?:\d{4}|\d{2})/g];

// Un numéro de compte, de carte ou de téléphone (9 chiffres ou plus), un IBAN, un mot de passe ou un jeton, un net, une commission ou une
// marge chiffrés : la raison, ou null. Une procédure part chez le modèle pour toute l'équipe.
export function raisonRefus(texte) {
  const t = plat(texte);
  const c = DATES.reduce((x, d) => x.replace(d, " "), t);
  if (/(^|[^a-z0-9])[a-z]{2}[0-9]{2}( ?[a-z0-9]{4}){2,7}( ?[a-z0-9]{1,4})?($|[^a-z0-9])/.test(t)) return "coordonnees";
  if (/([0-9][ ./()+-]?){8}[0-9]/.test(c)) return "coordonnees";
  if (/(^|[^a-z0-9])(iban|swift|bic|mot de passe|password|code pin|pin code|api key|cle api|token|jeton d.acces)($|[^a-z0-9])/.test(t)) return "identifiant";
  // Un montant s'écrit aussi « 1 500 », « 1'500 », « 1,500 » ; un pourcentage n'a parfois qu'un chiffre (« 8 % »).
  if (/(^|[^a-z0-9])(nets?|nett|netto|commissions?|marges?|margins?)($|[^a-z0-9])[^a-z0-9]{0,4}((de|of|is|a) )?[^a-z0-9]{0,3}([0-9]([ .,'’]?[0-9])+|[0-9]+ ?%)/.test(t)) return "montant_interne";
  if (/([0-9]([ .,'’]?[0-9])+( ?%| ?[a-z]{3,4})?|[0-9]+ ?%) ?(de )?(nets?|nett|commissions?|marges?|margins?)($|[^a-z0-9])/.test(t)) return "montant_interne";
  return null;
}

const uneLigne = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const paragraphes = (v) =>
  String(v ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// La procédure nettoyée, ou { erreur, champ } : jamais coupée en silence.
export function validerProcedure({ titre, quand, corps } = {}) {
  const p = { titre: uneLigne(titre), quand: uneLigne(quand), corps: paragraphes(corps) };
  if (p.titre.length < 3) return { erreur: "titre_court", champ: "titre" };
  if (p.titre.length > TITRE_MAX) return { erreur: "titre_long", champ: "titre" };
  if (p.quand.length < 3) return { erreur: "quand_court", champ: "quand" };
  if (p.quand.length > QUAND_MAX) return { erreur: "quand_long", champ: "quand" };
  if (p.corps.length < 10) return { erreur: "corps_court", champ: "corps" };
  if (p.corps.length > CORPS_MAX) return { erreur: "corps_long", champ: "corps" };
  for (const champ of ["titre", "quand", "corps"]) {
    const r = raisonRefus(p[champ]);
    if (r) return { erreur: r, champ };
  }
  return p;
}
// La clé d'un titre : deux procédures d'une entreprise n'ont jamais le même.
export const cleTitre = (t) => plat(t);
