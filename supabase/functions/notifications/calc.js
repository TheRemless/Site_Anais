// Calculs du distributeur de notifications (lot L19), sans réseau ni base : testés sous Node (tests/gestion-notifications.test.js).
import { titreResume } from "../_socle/notifications-catalogue.js";

// Taille maximale d'une charge Web Push chiffrée : 4 Ko. On garde de la marge pour le chiffrement (en-têtes, remplissage).
export const CHARGE_MAX = 3000;

// Délai maximal d'un envoi au service de push (millisecondes).
export const DELAI_ENVOI = 10_000;

// Découpe une liste en paquets de `taille` (les résultats d'un paquet sont notés avant d'envoyer le suivant).
export function paquets(elements, taille) {
  const sortie = [];
  for (let i = 0; i < elements.length; i += taille) sortie.push(elements.slice(i, i + taille));
  return sortie;
}

// L'adresse ouverte au toucher : un lien interne « #/… » devient « /gestion/#/… » (le service worker résout depuis l'origine).
export function urlDe(lien) {
  if (!lien) return "/gestion/";
  if (lien.startsWith("#/")) return `/gestion/${lien}`;
  return lien;
}

// Le message d'un groupe : un seul élément garde son titre et son corps ; plusieurs deviennent « n nouvelles demandes du site », avec le
// dernier titre en corps. Le regroupement se fait ici, côté serveur : sur iPhone, `tag` ne remplace pas une notification déjà affichée.
// `tag` : celui du groupe (Android et bureau remplacent alors le résumé précédent), sinon « gestion », comme les rappels d'aujourd'hui.
// `nonlus` sert à la pastille de l'app (setAppBadge, lot L20).
export function chargePush(groupe) {
  const n = Math.max(1, Number(groupe.nombre) || 1);
  const titre = n > 1 ? titreResume(groupe.type, n, groupe.langue) : String(groupe.titre || "");
  const corps = n > 1 ? String(groupe.titre || "") : String(groupe.corps || "");
  const charge = {
    titre,
    corps,
    url: urlDe(groupe.lien),
    tag: groupe.cle_groupe ? `n-${groupe.cle_groupe}`.slice(0, 120) : "gestion",
    type: groupe.type,
    nonlus: Number(groupe.nonlus) || 0,
  };
  let texte = JSON.stringify(charge);
  // Trop long (texte très chargé en caractères multi-octets) : on raccourcit le corps, jamais le lien.
  while (new TextEncoder().encode(texte).length > CHARGE_MAX && charge.corps.length > 0) {
    charge.corps = charge.corps.slice(0, Math.floor(charge.corps.length * 0.7));
    texte = JSON.stringify(charge);
  }
  return texte;
}

// Options de web-push : TTL égal au temps qui reste avant l'expiration (au moins une minute), urgence du service de push.
export function optionsPush(groupe, maintenant = new Date()) {
  const reste = Math.floor((new Date(groupe.expire_le).getTime() - maintenant.getTime()) / 1000);
  const urgency = groupe.urgence === "urgente" ? "high" : groupe.urgence === "basse" ? "low" : "normal";
  // R382-13 : un service de push qui ne répond pas ne bloque pas un ouvrier jusqu'à l'arrêt de la fonction.
  return { TTL: Math.max(60, Math.min(reste, 7 * 86400)), urgency, timeout: DELAI_ENVOI };
}

// Ce que devient un envoi après la réponse du service de push. 404 et 410 : l'appareil s'est désabonné ou l'app a été supprimée.
export function resultatEnvoi(groupe, erreur) {
  if (!erreur) return { envois: groupe.envois, etat: "envoye" };
  const code = erreur.statusCode || erreur.status || 0;
  const message = String(code || erreur.message || erreur).slice(0, 300);
  if (code === 404 || code === 410) return { envois: groupe.envois, etat: "retire", erreur: message };
  return { envois: groupe.envois, etat: "echec", erreur: message };
}

// Exécute `travail` sur chaque élément, `largeur` à la fois (les services de push répondent en quelques centaines de millisecondes).
export async function parPaquets(elements, largeur, travail) {
  const sorties = new Array(elements.length);
  let i = 0;
  const ouvriers = Array.from({ length: Math.min(largeur, elements.length) }, async () => {
    while (i < elements.length) {
      const k = i++;
      sorties[k] = await travail(elements[k]);
    }
  });
  await Promise.all(ouvriers);
  return sorties;
}
