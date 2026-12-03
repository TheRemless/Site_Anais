// Écran de l'Assistant : ce qui touche à l'argent (03.12.2026). Quels outils réservent une discussion, et les questions proposées sur une
// discussion vide à qui a les droits quelque part dans l'agence, avec le vrai mois. Logique pure, testée.
import { tr, moisLong } from "./i18n.mjs";
import { reglagesFid } from "./fiduciaire-calc.mjs";

// Les outils de la Banque et de la comptabilité (NOMS_OUTILS_ARGENT, agent-banque-lecture.mjs ; un test compare), sans charger leur code.
export const estOutilArgent = (nom) => /^(banque|compta)_/.test(String(nom || ""));

const moisDecale = (iso, n) => {
  const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
// Les dix premiers jours du mois, « où en est le mois » parle encore du mois d'avant : c'est celui qu'on boucle.
export function suggestionsArgent({ aujourdhui, entreprises = [] }) {
  // La même règle que les outils (agent-compta-lecture.mjs, accesDe) : jamais une suggestion sans outil pour y répondre, ni l'inverse.
  const a = (...codes) => entreprises.some((e) => codes.every((c) => (e.permissions || []).includes(c)));
  const finances = a("dossiers.lire", "finances.voir");
  const nets = a("dossiers.lire", "partenaires.nets");
  const banque = a("banque.voir");
  const fiduciaire = entreprises.some((e) => ((e.permissions || []).includes("fiduciaire.gerer") || (e.permissions || []).includes("fiduciaire.preparer")) && reglagesFid(e.reglages || {}).actif);
  const argent = finances || nets || banque;
  if (!argent && !fiduciaire) return [];
  const tot = Number(aujourdhui.slice(8, 10)) <= 10;
  const courant = moisLong(moisDecale(aujourdhui, tot ? -1 : 0));
  const dernier = moisLong(moisDecale(aujourdhui, -1));
  return [
    argent ? tr("Où en est {mois} ?", { mois: courant }) : null,
    finances || nets ? tr("Qui nous doit de l'argent ?") : null,
    argent ? tr("Que manque-t-il pour boucler {mois} ?", { mois: dernier }) : null,
    fiduciaire ? tr("Qu'est-ce qui reste à faire pour la fiduciaire ?") : null,
  ].filter(Boolean);
}
