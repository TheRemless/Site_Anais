// Mise en page condensée des relevés : plusieurs partenaires se suivent sur la même page, pour que la fiduciaire n'imprime pas une feuille par
// partenaire (demande d'Anaïs du 03.12.2026). Ici les seules règles de coupe, sans navigateur ; releves-pdf.mjs mesure et pose.
//
// Un bloc (un partenaire) est une liste de groupes d'éléments qui ne se séparent pas : l'en-tête du partenaire avec sa première ligne, la
// dernière ligne avec les totaux. Un bloc qui tient sur une page n'est jamais coupé ; un bloc plus long se coupe entre deux groupes.
//
// page : { poser(element) ; deborde() ; vide() : rien d'autre que l'en-tête de page et les rappels ; nouvelle() ; marque() : repère de ce qui
// est posé ; revenir(repere) ; supprimer() : retire la dernière page ouverte et revient à la précédente }.
export function enchainer(blocs, page) {
  for (const bloc of blocs) {
    const essayer = (elements) => {
      const repere = page.marque();
      for (const x of elements) page.poser(x);
      if (!page.deborde()) return true;
      page.revenir(repere);
      return false;
    };
    const tout = bloc.groupes.flat();
    // À la suite sur la page en cours, sinon entier sur une page neuve.
    if (essayer(tout)) continue;
    if (!page.vide()) {
      page.nouvelle();
      if (essayer(tout)) continue;
      page.supprimer();
    }
    // Plus long qu'une page : il commence là où il reste de la place et continue, avec un rappel du partenaire sur chaque page suivante.
    let commence = false;
    const suite = () => {
      page.nouvelle();
      if (commence && bloc.rappel) page.poser(bloc.rappel());
    };
    for (const groupe of bloc.groupes) {
      if (essayer(groupe)) {
        commence = true;
        continue;
      }
      if (!page.vide()) {
        suite();
        if (essayer(groupe)) {
          commence = true;
          continue;
        }
      }
      // Un groupe plus haut qu'une page vide se pose élément par élément : rien n'est coupé sans qu'on le voie (R468-02). Un seul élément
      // trop haut reste posé, et la page qui déborde empêche le PDF de sortir.
      for (const x of groupe) {
        if (!essayer([x])) {
          if (!page.vide()) suite();
          page.poser(x);
        }
        commence = true;
      }
    }
  }
}

// Les groupes d'un tableau placé entre un en-tête et un pied qui ne s'en détachent pas. Une coupe laisse au moins trois lignes avec l'en-tête
// et deux avec le pied : une ligne seule en bas d'une page ou en haut de la suivante se lit mal.
export function groupesDe(tete, lignes, pied, { debut = 3, fin = 2 } = {}) {
  if (lignes.length < debut + fin) return [[...tete, ...lignes, ...pied]];
  return [[...tete, ...lignes.slice(0, debut)], ...lignes.slice(debut, -fin).map((l) => [l]), [...lignes.slice(-fin), ...pied]];
}
