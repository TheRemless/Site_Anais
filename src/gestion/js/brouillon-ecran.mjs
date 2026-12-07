// Brouillon d'un écran de saisie (Nouveau dossier, audit du 07.12.2026) : ce qui est tapé reste dans cette session du navigateur quand on
// quitte l'écran par le menu ou le retour, comme la saisie d'une fenêtre fermée par erreur. Même préfixe que les fenêtres : effacé à la
// déconnexion (purgerBrouillons, ui.mjs). `origine` : ce dont l'écran est parti (une demande collée) ; un autre départ ne le reprend pas.
export function brouillonEcran(cle, origine = "", stockage = () => globalThis.sessionStorage) {
  const nom = `gestion-brouillon:ecran:${cle}`;
  // Stockage refusé (navigation privée) ou valeur abîmée : pas de brouillon, l'écran fonctionne comme avant.
  const essayer = (geste) => {
    try {
      return geste(stockage());
    } catch {
      return null;
    }
  };
  return {
    lire: () =>
      essayer((s) => {
        const v = JSON.parse(s.getItem(nom) || "null");
        return v && v.origine === origine ? v.valeurs : null;
      }),
    // Revenu à l'état de départ : il n'y a plus rien à reprendre.
    garder: (valeurs, depart) => void essayer((s) => (JSON.stringify(valeurs) === JSON.stringify(depart) ? s.removeItem(nom) : s.setItem(nom, JSON.stringify({ origine, valeurs })))),
    oublier: () => void essayer((s) => s.removeItem(nom)),
  };
}
