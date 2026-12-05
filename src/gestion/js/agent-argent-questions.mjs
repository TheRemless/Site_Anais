// Une question de la comptabilité répondue par une carte de l'Assistant (04.12.2026) : sa référence, ce que la carte montre, et l'empreinte que
// l'écran compare au clic avec la question telle que la base la pose encore. Calcul pur, commun à la fonction « agent » et à l'écran.
// Le geste lui-même est celui de l'écran Comptabilité : controles-compta-actions.mjs, preparer.
import { valeursSolution } from "./controles-compta-calc.mjs";

// Les réponses qu'une carte donne. Les autres (effacer, annuler, corriger un moyen) restent dans l'écran.
export const CODES_QUESTION = ["rattacher", "normal", "attendre"];

const empreinte32 = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36).padStart(7, "0");
};
export const refQuestion = (mois, id) => `Q-${String(mois).replace("-", "")}-${empreinte32(String(id))}`;

// Ce que la personne avait sous les yeux : la question, ses fiches et la solution choisie, mouvements compris.
export const empreinteQuestion = (c, s) => empreinte32(JSON.stringify([c.id, c.type, Number(c.montant), c.fiches.map((f) => [f.cle, f.empreinte, Number(f.rattache)]), s.code, (s.mouvements || []).map((m) => [m.mouvement_id, m.vu.map((v) => [v.id, Number(v.montant), Number(v.prendre)]), m.parts.map((p) => [p.cible, p.cible_id, Number(p.montant)])]), valeursSolution(s, c, {}) || []]));

export function syntheseQuestion({ c, s, cx, devise }) {
  const qui = (f) => {
    const d = f.dossier_id ? cx.dossierDe(f.dossier_id) : null;
    const client = d ? cx.clientDe(d.client_id) : null;
    return { dossier: (d && d.ref) || "", client: client ? [client.prenom, client.nom].filter(Boolean).join(" ") : "", libelle: String(f.libelle || "").slice(0, 120), date: f.date || "", montant: Number(f.montant) };
  };
  return {
    devise, montant: Number(c.montant), cible: c.cible,
    pourquoi: c.pourquoi, solution: { titre: s.titre, raison: s.raison || null },
    services: c.fiches.slice(0, 20).map(qui),
    mouvements: (s.mouvements || []).map((m) => ({ date: m.date, montant: m.montant, qui: String(m.nom || "").replace(/\d{5,}/g, "…").slice(0, 80), part: m.parts.reduce((t, p) => Math.round((t + Number(p.montant)) * 100) / 100, 0), reste: Math.round((m.montant - m.apres.filter((p) => p.cible_id || p.libelle).reduce((t, p) => t + Number(p.montant), 0)) * 100) / 100 })),
    noter: (s.valeurs || []).some((v) => v.valeurs && v.valeurs.commission_recue !== undefined),
    jours: s.jours || null,
  };
}
