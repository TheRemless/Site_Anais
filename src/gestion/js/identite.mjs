// Le nom et l'icône de l'application installée (M-17). Le logiciel a les siens (produit.json) ; l'organisation d'origine, nommée par la
// plateforme (plateforme_reglages, clé « application », migration 243), garde ceux qu'elle avait. Noté sur l'appareil : amorce.js s'en sert
// avant la connexion, sw.js pour l'icône des notifications. Sans la migration, rien n'est noté et l'appareil garde ce qu'il montrait.
// Lu par amorce.js : ce module ne s'exécute qu'une fois tout le code du premier écran arrivé.
if (typeof window !== "undefined") window.gestionDemarree = true;

const CLE = "gestion-identite";
const CACHE = "gestion-identite-v1";
const JOUR = 24 * 3600 * 1000;

// Pure : ce que dit la plateforme pour cette organisation. null : elle ne dit rien.
export const identiteDe = (reglagesPlateforme, organisationId) => {
  const application = reglagesPlateforme && reglagesPlateforme.application;
  if (!application || !("origine" in application) || !organisationId) return null;
  return application.origine === organisationId ? "origine" : "neutre"; // origine null : plus aucune agence ne garde l'ancienne application
};

async function noter(identite) {
  localStorage.setItem(CLE, identite);
  localStorage.setItem(`${CLE}-le`, String(Date.now()));
  const icone = document.querySelector('link[rel="icon"]');
  if (icone && "caches" in window) await (await caches.open(CACHE)).put("/gestion/identite", new Response(icone.getAttribute("href")));
}

let faite = null;
// Appelée à chaque organisation chargée : une lecture par jour au plus, quelques secondes après le premier écran, jamais d'erreur à l'écran.
export function suivreIdentite(store, organisationId) {
  if (typeof document === "undefined" || typeof window === "undefined" || !window.gestionIdentite || !organisationId || faite === organisationId || !store.plateformeReglages) return;
  faite = organisationId;
  // La démo partage ce navigateur avec l'outil réel : elle change l'icône de son onglet, jamais l'application installée.
  const demo = typeof store.utilisateursDemo === "function";
  if (!demo && localStorage.getItem(`${CLE}-org`) === organisationId && Date.now() - Number(localStorage.getItem(`${CLE}-le`)) < JOUR) return;
  setTimeout(async () => {
    try {
      const identite = identiteDe(await store.plateformeReglages(), organisationId);
      if (!identite) return;
      window.gestionIdentite(identite, demo);
      if (demo) return;
      localStorage.setItem(`${CLE}-org`, organisationId);
      await noter(identite);
    } catch {
      faite = null; // hors ligne ou stockage refusé : au prochain chargement
    }
  }, demo ? 0 : 4000);
}
