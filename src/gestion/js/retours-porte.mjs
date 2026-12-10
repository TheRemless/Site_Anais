// La porte du lot Signaler (refonte, 06.12.2026) : tout ce que le premier écran en charge, en quelques lignes. Le reste (la feuille, les écrans, le
// journal, la file) arrive à la demande ou au repos (budget du premier écran, tests/gestion-budget-vitesse.test.js).
//   window.G_SIGNALER.ouvrir({ ecran, dossierId }) : contrat du brief commun ; la feuille Dire montre « Ce truc ne va pas » quand l'objet existe.
//   window.G_SIGNALER.gestes() : les derniers gestes du journal, posés par le journal quand il tourne (vide sinon).
//   demarrerRetours() : à appeler une fois la session ouverte. Remet la file des retours en route et réveille le journal s'il a été accepté.
import { etat } from "./etat.mjs";
import { toast } from "./ui.mjs";
import { tr } from "./i18n.mjs";

const repos = (f, delai = 2500) => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: delai * 2 }) : setTimeout(f, delai));
const lireLocal = (cle) => {
  try {
    return localStorage.getItem(cle);
  } catch {
    return null;
  }
};

if (typeof window !== "undefined") {
  window.G_SIGNALER = {
    href: "#/retours",
    gestes: () => [],
    ouvrir: (options = {}) =>
      import("./retours-signaler.mjs")
        .then((m) => m.ouvrirSignaler(options || {}))
        .catch((err) => {
          // Hors connexion, la feuille pas encore sur l'appareil : le dire sans recharger.
          console.error(err);
          toast(navigator.onLine === false ? tr("Hors connexion : la feuille Signaler n'est pas encore sur cet appareil. Elle s'ouvrira dès le retour du réseau.") : tr("La feuille Signaler n'a pas pu s'ouvrir. Réessayez."), true);
          return false;
        }),
  };
}

// La file des retours (un retour parti hors connexion attend sur l'appareil) : vidée au chargement et au retour du réseau.
async function vider() {
  const { viderLaFile } = await import("./retours-envoi.mjs");
  const { partis } = await viderLaFile();
  if (partis.length) window.dispatchEvent(new CustomEvent("gestion:retour-envoye"));
  if (partis.length) toast(partis.length > 1 ? tr("Réseau revenu : vos retours sont partis.") : tr("Réseau revenu : votre retour est parti."));
}
let demarre = false;
export function demarrerRetours() {
  if (typeof window === "undefined" || !etat.session || demarre) return;
  demarre = true;
  const uid = etat.session.id;
  window.addEventListener("online", () => lireLocal(`gestion-retours-file:${uid}`) && vider().catch(() => {}));
  repos(() => {
    if (lireLocal(`gestion-retours-file:${uid}`)) vider().catch(() => {});
    // La feuille et sa feuille de style arrivent au repos, une fois : hors connexion, Signaler s'ouvre quand même et garde le retour (jamais en économie de données).
    if (navigator.onLine !== false && !(navigator.connection && navigator.connection.saveData)) {
      import("./retours-signaler.mjs").catch(() => {});
      import("./views/retours.mjs").catch(() => {});
      const l = document.createElement("link");
      l.rel = "prefetch";
      l.href = new URL("css/retours.css", document.baseURI).href;
      document.head.append(l);
    }
    // Le journal ne se charge que s'il a été accepté sur cet appareil. Sans copie récente de l'accord (autre appareil, première visite), la base
    // est interrogée une fois par jour, jamais plus.
    let copie = null;
    try {
      copie = JSON.parse(lireLocal(`gestion-accord-file:${uid}`) || "null");
    } catch {
      copie = null;
    }
    const recente = copie && Date.now() - (copie.le || 0) < 864e5;
    if ((copie && copie.accepte && !copie.pause) || !recente) import("./retours-journal.mjs").then((m) => m.demarrer()).catch(() => {});
  }, 6000);
}
export function arreterRetours() {
  demarre = false;
  // Le retour en cours de la personne qui part ne se retrouve pas chez la suivante (son brouillon reste à elle, sous son identifiant).
  if (window.G_SIGNALER && window.G_SIGNALER.oublier) window.G_SIGNALER.oublier();
  import("./retours-journal.mjs").then((m) => m.aLaDeconnexion()).catch(() => {});
}
