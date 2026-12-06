// Envoyer un retour, ou le garder sur l'appareil tant qu'il n'y a pas de réseau (lot Signaler, 06.12.2026). Un seul endroit choisit l'accès
// (base ou démo) et vide la file locale : au retour du réseau, au chargement de l'outil et avant chaque nouvel envoi. L'identifiant du retour
// est fixé à la création : un envoi rejoué après une coupure ne crée rien de plus.
import { etat } from "./etat.mjs";
import { fileRetours } from "./retours-file.mjs";

// La feuille de style du lot, posée à la première utilisation (jamais au premier écran).
const CSS = "css/retours.css";
export const chargerStyle = () => {
  if (document.querySelector('link[data-feuille="retours"]')) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.dataset.feuille = "retours";
  l.href = new URL(CSS, document.baseURI).href;
  document.head.append(l);
};

let accesCourant = null;
export async function acces() {
  if (accesCourant && accesCourant.pour === etat.store) return accesCourant.acces;
  const a = etat.store.mode === "supabase" ? await etat.store.retoursAcces() : (await import("./retours-local.mjs")).creerAccesLocal();
  accesCourant = { pour: etat.store, acces: a };
  return a;
}

const enBlob = async (url) => (url ? (await fetch(url)).blob() : null);
const enUrl = (blob) => new Promise((f) => { const l = new FileReader(); l.onload = () => f(l.result); l.onerror = () => f(null); l.readAsDataURL(blob); });

// Une tentative d'envoi, sans toucher à la file : { etat: "envoye", retour } ou { etat: "hors_ligne" } ou { etat: "refus", erreur }.
async function tenter(retour, image) {
  const a = await acces();
  const r = await a.envoyer(retour, { image, uid: etat.session.id });
  if (r && r.ok) return { etat: "envoye", retour: r.retour, sansImage: !!r.sansImage };
  if (r && r.erreur === "hors_ligne") return { etat: "hors_ligne" };
  return { etat: "refus", erreur: (r && r.erreur) || "base" };
}

// Rend { etat: "envoye", retour } ou { etat: "attente" } (gardé sur l'appareil) ou { etat: "refus", erreur }. `image` : un Blob ou rien.
export async function envoyerRetour(retour, image = null) {
  const uid = etat.session.id;
  const r = await tenter(retour, image);
  if (r.etat === "envoye") {
    fileRetours.retirer(uid, retour.id);
    return r;
  }
  if (r.etat === "hors_ligne") {
    const garde = fileRetours.ajouter(uid, { id: retour.id, retour, image: image ? await enUrl(image) : null, gardeLe: Date.now() });
    return garde ? { etat: "attente", retour: { ...retour, etat: "attente", envoye_le: new Date().toISOString(), fil: [], lu_par_auteur: true } } : { etat: "refus", erreur: "stockage_plein" };
  }
  return r;
}

// Vide la file : un élément après l'autre, le plus ancien d'abord, sans changer son rang tant qu'il n'est pas parti. Rend ceux qui sont partis et ceux
// que la base a refusés (un refus hors réseau sort de la file : le rejouer sans fin n'aurait pas de sens).
export async function viderLaFile() {
  const uid = etat.session && etat.session.id;
  if (!uid || (typeof navigator !== "undefined" && navigator.onLine === false)) return { partis: [], refuses: [] };
  const partis = [];
  const refuses = [];
  for (const x of fileRetours.lire(uid)) {
    const r = await tenter(x.retour, x.image ? await enBlob(x.image) : null);
    if (r.etat === "envoye") {
      fileRetours.retirer(uid, x.id);
      partis.push(r.retour);
    } else if (r.etat === "refus") {
      fileRetours.retirer(uid, x.id);
      refuses.push({ id: x.id, erreur: r.erreur });
    } else break;
  }
  return { partis, refuses };
}
export const enAttente = () => (etat.session ? fileRetours.lire(etat.session.id).map((x) => ({ ...x.retour, etat: "attente", envoye_le: new Date(x.gardeLe || Date.now()).toISOString(), fil: [], lu_par_auteur: true })) : []);
