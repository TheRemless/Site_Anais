// Formulaires (MR-14, 29.11.2026) : les règles de validation, la garde de double envoi, la reprise après un échec et le défilement vers un
// champ en erreur. Logique pure, sans page, testée par tests/gestion-formulaires.test.js ; l'affichage est dans erreurs-formulaire.mjs.
import { verifierTelephoneClient, messageTelephone } from "./client-calc.mjs";
import { erreursTrajet } from "./trajet-calc.mjs";
import { siegesIncomplets } from "./creation-voucher-calc.mjs";
import { tr } from "./i18n.mjs";

const texte = (x) => String(x ?? "").trim();

// Un nombre facultatif saisi dans un champ. `illisible` : le navigateur a reçu autre chose qu'un nombre (la valeur est alors vide).
export function erreurNombre(valeur, { min = 0, entier = false, illisible = false } = {}) {
  if (illisible) return tr("Saisissez un nombre.");
  if (texte(valeur) === "") return "";
  const n = Number(texte(valeur).replace(",", "."));
  if (!Number.isFinite(n)) return tr("Saisissez un nombre.");
  if (n < min || (entier && !Number.isInteger(n))) return entier ? tr("Saisissez un nombre entier, {min} ou plus.", { min }) : tr("Saisissez un nombre, {min} ou plus.", { min });
  return "";
}

// Ce que le navigateur sait refuser seul (le formulaire n'affiche plus ses bulles) : date ou heure à moitié saisie, nombre illisible, motif.
export function erreurNavigateur({ type = "", illisible = false, motif = false } = {}) {
  if (illisible) return type === "date" ? tr("Complétez la date, ou videz le champ.") : type === "time" ? tr("Complétez l'heure, ou videz le champ.") : tr("Saisissez un nombre.");
  if (motif) return tr("Saisissez un nombre entier, {min} ou plus.", { min: 0 });
  return "";
}

// Client : un choix dans la liste, ou un nouveau client.
export function erreurClient({ choisi = "", nouveau = false, tape = "" } = {}) {
  if (choisi || nouveau) return "";
  return texte(tape) ? tr("Choisissez un client dans la liste, ou créez-en un.") : tr("Choisissez un client, ou créez-en un.");
}
export const erreurNomClient = (nom) => (texte(nom) ? "" : tr("Indiquez le nom de famille du client."));
// Le téléphone garde la règle des fiches client (client-calc.mjs) : vide accepté, sinon avec son indicatif, jamais deviné.
export function erreurTelephone(saisie) {
  const v = verifierTelephoneClient(saisie, "");
  return v.ok ? "" : messageTelephone(v.raison, v.proposition);
}
// `existe(ref)` : le numéro est déjà celui d'un dossier. `refus` : { valeur, message } rendu par la base, valable tant que le numéro n'a pas changé.
export function erreurNumero(ref, { existe = () => false, manquant = "", refus = null } = {}) {
  if (!texte(ref)) return manquant;
  if (refus && texte(refus.valeur) === texte(ref)) return refus.message;
  return existe(ref) ? tr("Ce numéro existe déjà. Modifiez-le.") : "";
}

// Les champs du voucher qui bloquent la création, tous les services d'un coup (retour au point de départ, sièges).
// `parService` : la sortie de avecSiegesRequis. Rend [{ index, ligneIds, suffixe, code }] dans l'ordre des services.
const SUFFIXES = { programme_trajet: "programme-trajet", duree_h: "duree-h", sieges: "sieges" };
export function erreursServices(parService = []) {
  const out = [];
  parService.forEach((x, index) => {
    for (const [champ, code] of Object.entries(erreursTrajet(x.details || {}))) out.push({ index, ligneIds: x.ligneIds || [], suffixe: SUFFIXES[champ] || champ, code });
    const s = siegesIncomplets([x]);
    if (s) out.push({ index, ligneIds: s.ligneIds, suffixe: "sieges", code: s.code });
  });
  return out;
}

// Garde de double envoi : tant qu'un envoi court, les suivants (double clic, Entrée répétée) sont ignorés.
export function gardeEnvoi() {
  let occupe = false;
  return {
    get occupe() {
      return occupe;
    },
    async lancer(fn) {
      if (occupe) return false;
      occupe = true;
      try {
        await fn();
      } finally {
        occupe = false;
      }
      return true;
    },
  };
}

// Indicateur d'attente (grille de mouvement, règle 7) : rien sous 200 ms, puis gardé 400 ms au moins ; au-delà de 10 s, on le dit.
export const ATTENTE = { apres: 200, minimum: 400, long: 10000 };
export const attenteRestante = (montreDepuis, maintenant) => (montreDepuis === null ? 0 : Math.max(0, ATTENTE.minimum - (maintenant - montreDepuis)));

export const estErreurReseau = (err) => /failed to fetch|fetch failed|networkerror|network error|network request failed|load failed|connexion|timeout|timed out|err_internet/i.test(String((err && err.message) || err || ""));
export const estDoublon = (err) => /duplicate|unique|23505/i.test(String((err && err.message) || "")) || !!(err && err.code === "23505");
// Seul un doublon de numéro se corrige en changeant le numéro : une autre contrainte nommée n'en est pas un.
export function estDoublonNumero(err) {
  if (!estDoublon(err)) return false;
  const nommee = /constraint "([^"]+)"/i.exec(String((err && err.message) || ""));
  return !nommee || /ref|numero/i.test(nommee[1]);
}
const REFUS_DE_DROIT = /row-level security|permission denied|not authorized|42501/i;
// Un message de la base, en anglais technique : il va dans la console, jamais à l'écran.
const TECHNIQUE = /violates|constraint|relation |column |syntax error|duplicate key|PGRST|JWT|\bschema\b|\bSQL\b|TypeError|undefined|\bnull\b/i;
export function messageEchec(err) {
  const brut = String((err && err.message) || err);
  if (estErreurReseau(err)) return tr("Connexion impossible : rien de ce que vous avez saisi n'est perdu. Vérifiez le réseau, puis réessayez.");
  if (REFUS_DE_DROIT.test(brut) || (err && err.code === "42501")) return tr("Votre rôle ne permet pas cet enregistrement.");
  if (TECHNIQUE.test(brut)) return tr("Enregistrement refusé. Réessayez, et signalez-le si cela continue.");
  return tr("Enregistrement impossible : {message}", { message: brut });
}

// Reprise après un échec : la création écrit le client, puis le dossier, puis la facture. Avant de réessayer, on cherche ce qui a déjà été écrit
// (absent de `avant`, les identifiants connus avant le premier essai) pour ne jamais créer un second client ni un second dossier.
// Rend { clientId, dossier } : le client à réutiliser, le dossier commencé à ouvrir.
export function aReprendre({ avant, clients = [], dossiers = [], clientChoisi = "", nouveau = null, ref = "" }) {
  let clientId = clientChoisi;
  if (!clientId && nouveau) {
    const chiffres = (t) => texte(t).replace(/\D/g, "").replace(/^00/, "");
    const c = clients.find((x) => !avant.clients.has(x.id) && texte(x.nom) === texte(nouveau.nom) && texte(x.prenom) === texte(nouveau.prenom) && chiffres(x.telephone) === chiffres(verifierTelephoneClient(nouveau.telephone, "").valeur || nouveau.telephone));
    clientId = c ? c.id : "";
  }
  const dossier = clientId ? dossiers.find((d) => !avant.dossiers.has(d.id) && texte(d.ref) === texte(ref) && d.client_id === clientId) || null : null;
  return { clientId, dossier };
}

// Attend une réponse, au plus `ms` : { fini: false } si elle n'est pas venue. La promesse, elle, continue : on peut l'attendre de nouveau.
export function avecDelai(promesse, ms, { planifier = (f, d) => setTimeout(f, d), deplanifier = (m) => clearTimeout(m) } = {}) {
  return new Promise((ok, ko) => {
    const minuteur = planifier(() => ok({ fini: false }), ms);
    promesse.then(
      (valeur) => (deplanifier(minuteur), ok({ fini: true, valeur })),
      (err) => (deplanifier(minuteur), ko(err))
    );
  });
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
// Avant de reprendre après un échec, il faut avoir réellement relu la base. « ignore » (une relecture court déjà) ne prouve rien : on
// attend et on redemande. Rend false si la relecture n'a pas pu se faire : rien ne doit alors être créé.
export async function relireVraiment(synchroniser, { essais = 12, pause = 500, attendre = dormir } = {}) {
  for (let i = 0; i < essais; i++) {
    try {
      if ((await synchroniser()) !== "ignore") return true;
    } catch {
      return false;
    }
    if (i < essais - 1) await attendre(pause);
  }
  return false;
}

// Écrire une seule fois, côté base : la ligne porte un identifiant choisi avant l'envoi (clé primaire). Réponse perdue puis nouvel essai :
// la base refuse le doublon, ou la ligne se retrouve à la relecture ; dans les deux cas elle est déjà là.
export const estDoublonCle = (err) => estDoublon(err) && !/constraint "(?![^"]*_pkey")[^"]+"/i.test(String((err && err.message) || ""));
export async function ecrireUneFois({ existe = async () => false, inserer }) {
  if ((await existe()) === true) return "deja";
  try {
    await inserer();
    return "ecrit";
  } catch (err) {
    if (estDoublonCle(err)) return "deja";
    throw err;
  }
}
// Ce qui part et n'est pas encore confirmé, gardé dans le navigateur : il survit à un changement d'écran et à un rechargement.
export function envoiGarde(stockage, cle) {
  return {
    lire() {
      try {
        return JSON.parse(stockage().getItem(cle) || "null");
      } catch {
        return null;
      }
    },
    garder(valeur) {
      try {
        stockage().setItem(cle, JSON.stringify(valeur));
      } catch {
        // stockage refusé : l'identifiant vit le temps de l'écran
      }
    },
    oublier() {
      try {
        stockage().removeItem(cle);
      } catch {
        // idem
      }
    },
  };
}
// L'identifiant d'un nouveau client : celui de l'envoi non confirmé quand c'est la même personne, sinon un neuf.
export const identifiantPour = (garde, personne, nouveau) => (garde && garde.personne === JSON.stringify(personne) ? garde.id : nouveau());

// Où faire défiler pour montrer un champ en erreur, sous l'en-tête collant et au-dessus du clavier ou de la barre du bas.
// Au toucher, le champ se place en haut : le clavier qui s'ouvre ne le recouvre pas. À la souris, on ne bouge que s'il est hors de vue.
// Rend la position de défilement, ou null s'il n'y a rien à faire. `haut`/`bas` : le bloc du champ, dans la fenêtre.
export function cibleDefilement({ haut, bas, y, enTete = 0, piedFixe = 0, hauteur, tactile = false, marge = 16 }) {
  const visible = haut >= enTete + marge && bas <= hauteur - piedFixe - marge;
  if (visible && !tactile) return null;
  const cible = Math.max(0, Math.round(y + haut - enTete - marge));
  return cible === Math.round(y) ? null : cible;
}
