// La file locale du lot Signaler (06.12.2026) : un retour ou un paquet de journal qui n'a pas pu partir (pas de réseau) attend sur l'appareil
// et repart tout seul au retour du réseau. Chaque élément porte son identifiant : la base reconnaît un second envoi et ne crée rien deux fois.
// Le stockage refusé ou plein ne casse rien : l'élément n'est alors pas gardé et l'appelant le dit. Une file par personne.
import { ajouterALaFile, retirerDeLaFile, MAX_FILE } from "./retours-calc.mjs";

const cle = (genre, uid) => `gestion-${genre}-file:${uid || "aucun"}`;
// Un élément gardé depuis plus de 30 jours n'est plus rejoué : un appareil resté éteint ne renvoie pas un vieux retour.
const DUREE_MAX_MS = 30 * 864e5;
const lire = (genre, uid) => {
  try {
    const x = JSON.parse(localStorage.getItem(cle(genre, uid)) || "[]");
    return Array.isArray(x) ? x.filter((e) => !e.gardeLe || Date.now() - e.gardeLe < DUREE_MAX_MS) : [];
  } catch {
    return [];
  }
};
const ecrire = (genre, uid, liste) => {
  try {
    if (liste.length) localStorage.setItem(cle(genre, uid), JSON.stringify(liste));
    else localStorage.removeItem(cle(genre, uid));
    return true;
  } catch {
    return false;
  }
};

export const fileRetours = {
  lire: (uid) => lire("retours", uid),
  // Rend faux quand l'appareil refuse de garder l'élément (stockage plein) : l'appelant garde alors le texte à l'écran.
  ajouter(uid, element) {
    const liste = ajouterALaFile(lire("retours", uid), element, MAX_FILE);
    if (ecrire("retours", uid, liste)) return true;
    // Trop gros (l'image) : le texte part seul plutôt que de se perdre.
    return ecrire("retours", uid, ajouterALaFile(lire("retours", uid), { ...element, image: null, imageRetiree: true }, MAX_FILE));
  },
  retirer: (uid, id) => ecrire("retours", uid, retirerDeLaFile(lire("retours", uid), id)),
  vider: (uid) => ecrire("retours", uid, []),
};

// Le journal : les paquets en attente, au plus 50 (le plus ancien part d'abord ; au-delà, les plus anciens sont abandonnés, jamais les nouveaux).
export const fileJournal = {
  lire: (uid) => lire("usage", uid),
  ajouter: (uid, paquet) => ecrire("usage", uid, [...lire("usage", uid).filter((x) => x.id !== paquet.id), paquet].slice(-50)),
  retirer: (uid, id) => ecrire("usage", uid, lire("usage", uid).filter((x) => x.id !== id)),
  vider: (uid) => ecrire("usage", uid, []),
};

// L'état connu de l'accord (accepté, en pause), gardé sur l'appareil pour que le journal sache s'il doit noter avant d'avoir interrogé la base.
// La base reste la référence : cette copie se corrige à chaque lecture de l'état.
export const accordLocal = {
  lire(uid) {
    try {
      const x = JSON.parse(localStorage.getItem(cle("accord", uid)) || "null");
      return x && typeof x === "object" ? x : null;
    } catch {
      return null;
    }
  },
  ecrire(uid, etat) {
    try {
      if (etat) localStorage.setItem(cle("accord", uid), JSON.stringify({ accepte: !!etat.accepte_le, pause: !!etat.pause_depuis, le: Date.now() }));
      else localStorage.removeItem(cle("accord", uid));
    } catch {
      // rien d'autre à faire
    }
  },
};
