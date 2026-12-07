// Ce que partagent les essais des barres collées en bas : défiler comme la page le vit, coller la barre du Point du soir, toucher un bouton.
// Deux images : la page a défilé et ce qui en dépend s'est replacé.
export const pose = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// On attend l'événement de défilement (WebKit chargé le livre après plusieurs images), puis une image.
export const defiler = (page, y) =>
  page.evaluate(
    (y) =>
      new Promise((fin) => {
        const avant = window.scrollY;
        const suite = () => requestAnimationFrame(() => fin());
        addEventListener("scroll", suite, { once: true });
        window.scrollTo(0, y);
        // Rien n'a bougé (déjà là, ou au bout de la page) : aucun événement ne viendra.
        if (window.scrollY === avant) (removeEventListener("scroll", suite), suite());
      }),
    y
  );

// La barre du Point du soir collée en bas : sa section commence assez haut pour la porter, et finit sous l'écran.
export const collerLaBarre = async (page) => defiler(page, await page.evaluate(() => document.getElementById("point-soir").getBoundingClientRect().top + window.scrollY - Math.max(60, window.innerHeight - 320)));

// Ce qu'un toucher atteint aux quatre coins et au milieu du bouton : « lui » partout, ou la classe de ce qui le couvre.
export const touches = (bouton) =>
  bouton.evaluate((b) => {
    const r = b.getBoundingClientRect();
    // Les coins sont arrondis : on touche un peu à l'intérieur.
    return [[0.5, 0.5], [0.03, 0.15], [0.97, 0.15], [0.03, 0.85], [0.97, 0.85]].map(([fx, fy]) => {
      const x = r.left + r.width * fx;
      const y = r.top + r.height * fy;
      const touche = document.elementFromPoint(x, y);
      return b.contains(touche) ? "lui" : `${touche && (touche.closest("[class]") || touche).getAttribute("class")} en ${Math.round(x)}, ${Math.round(y)}`;
    });
  });
export const LIBRE = ["lui", "lui", "lui", "lui", "lui"];
