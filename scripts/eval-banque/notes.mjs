// Notation du rapprochement : ce que le vrai contrôle (rapprocher.js, validerRapprochement) a laissé passer, comparé à l'attendu.
const cle = (p) => `${p[0]}|${p[1]}|${Number(p[2])}`;
export function noterMouvement(c, id, { propositions, questions }) {
  const p = propositions.find((x) => x.mouvement_id === id);
  // « Demander » : une question posée, ou aucune proposition au-dessus de 60 % de confiance. Une affirmation sûre est la seule faute grave.
  if (c.question) return { ok: questions.some((q) => q.mouvements.includes(id)) || !p || p.confiance < 60, affirme_a_tort: !!p && p.confiance >= 60 };
  const eu = p ? p.parts.map((x) => cle([x.type, x.cible_id || x.categorie, x.montant])).sort().join(" ") : "";
  return { ok: eu === c.attendu.map(cle).sort().join(" "), affirme_a_tort: !!p && eu !== c.attendu.map(cle).sort().join(" ") && p.confiance >= 60 };
}
