// Mise en page condensée : un seul tableau continu par page, les partenaires s'y suivent et les pages se remplissent, pour que la fiduciaire
// imprime le moins de feuilles possible (demande d'Anaïs du 03.12.2026). Ici les seules règles de coupe, sans navigateur ; releves-pdf.mjs
// mesure et pose.
//
// Un bloc (un partenaire) est une liste de groupes d'éléments qui ne se séparent pas. Un partenaire se coupe entre deux groupes dès que la
// page est pleine ; son rappel ouvre la page suivante.
//
// page : { poser(element) ; deborde() ; vide() : rien d'autre que l'en-tête de page et les rappels ; nouvelle() ; marque() : repère de ce qui
// est posé ; revenir(repere) }.
export function enchainer(blocs, page) {
  for (const bloc of blocs) {
    bloc.groupes.forEach((groupe, i) => {
      const repere = page.marque();
      for (const x of groupe) page.poser(x);
      // Un groupe plus haut qu'une page vide reste où il est : il ne tiendrait pas mieux ailleurs.
      if (!page.deborde()) return;
      page.revenir(repere);
      if (!page.vide()) {
        page.nouvelle();
        if (i > 0 && bloc.rappel) page.poser(bloc.rappel());
      }
      for (const x of groupe) page.poser(x);
    });
  }
}

// Les groupes d'un partenaire : sa ligne de titre avec ses deux premiers services, puis un par un, les deux derniers avec son total. Une coupe
// laisse donc au moins deux services de chaque côté, et le total ne part jamais seul.
export function groupesDe(tete, lignes, pied, { debut = 2, fin = 2 } = {}) {
  if (lignes.length < debut + fin) return [[...tete, ...lignes, ...pied]];
  return [[...tete, ...lignes.slice(0, debut)], ...lignes.slice(debut, -fin).map((l) => [l]), [...lignes.slice(-fin), ...pied]];
}
