// Pied de liste et voisins du panneau de la liste des dossiers (refonte, D13 et D16) : chargés à la demande avec le panneau.

// Totaux du pied de liste, par devise (jamais d'addition entre devises). Un dossier annulé ou sans suite compte dans le nombre
// de lignes mais pas dans les sommes : son total n'est plus dû, et son reste est déjà une alerte à part.
const HORS_SOMMES = new Set(["annule", "sans_suite"]);
export function totauxListe(lignes) {
  const parDevise = new Map();
  for (const r of lignes) {
    if (HORS_SOMMES.has(r.statut) || !r.total) continue;
    const devise = r.devise || "";
    const t = parDevise.get(devise) || { devise, total: 0, reste: 0, dossiers: 0 };
    t.total += Number(r.total) || 0;
    t.reste += Number(r.reste) > 0 ? Number(r.reste) : 0;
    t.dossiers += 1;
    parDevise.set(devise, t);
  }
  return [...parDevise.values()].map((t) => ({ ...t, total: Math.round(t.total * 100) / 100, reste: Math.round(t.reste * 100) / 100 }));
}

// Voisin dans la liste affichée (précédent -1, suivant +1) : la liste, pas la base, dicte l'ordre. Renvoie l'id, ou null au bout.
export function voisinDansListe(ids, courant, sens) {
  const i = ids.indexOf(courant);
  if (i < 0) return null;
  const j = i + (sens < 0 ? -1 : 1);
  return j >= 0 && j < ids.length ? ids[j] : null;
}
