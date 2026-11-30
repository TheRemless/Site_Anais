// Images des entreprises (lot L3, migration 171) : logo, titre, QR code, images de type et bandeau du voucher.
// Une image vit dans le Storage (bucket privé « images-entreprises », <entite_id>/<fichier>) et sa référence dans reglages.images_stockage
// ({ "apparence.logo": "<entite_id>/logo.png" }). Le champ lui-même garde l'image d'avant : une adresse, une image en data:, ou un ancien
// chemin « assets/… » d'avant le lot, servi depuis REPLI_ANCIENS tant que le fichier n'est pas téléversé.
// Les écrans lisent les réglages résolus (etat.mjs) : chaque champ y porte l'adresse à afficher. À l'enregistrement, deresoudreImages
// remet la valeur enregistrée de chaque image que la personne n'a pas changée, pour qu'aucune adresse signée n'entre en base.
// Logique pure, testée par tests/gestion-images-entreprise.test.js.

export const BUCKET_IMAGES = "images-entreprises";
// Les anciens fichiers d'agence (« assets/… » d'avant le lot) ne sont plus dans l'outil : ils sont servis par le site, à cette adresse.
export const PREFIXE_ANCIEN = "assets/";
export const REPLI_ANCIENS = "/images/gestion-reprise/";
// Validité d'une adresse signée : sept jours (une session plus longue relit les réglages et les signe à nouveau).
export const DUREE_SIGNATURE_S = 7 * 24 * 3600;

export const CHAMPS_IMAGES = ["apparence.logo", "apparence.titre_image", "apparence.qr_image", "apparence.type_images.devis", "apparence.type_images.facture", "voucher.bandeau"];

const lire = (o, chemin) => chemin.split(".").reduce((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);
function ecrire(o, chemin, v) {
  const cles = chemin.split(".");
  let x = o;
  for (const k of cles.slice(0, -1)) {
    if (!x[k] || typeof x[k] !== "object") return;
    x = x[k];
  }
  x[cles[cles.length - 1]] = v;
}

// Adresses signées connues, par chemin dans le bucket, avec l'heure de signature (notées après chaque lecture des réglages).
const signees = new Map();
export function noterAdresses(adresses, maintenant = Date.now()) {
  for (const [chemin, url] of Object.entries(adresses || {})) if (url) signees.set(chemin, { url, le: maintenant });
}
// Pour chaque adresse affichée, la valeur enregistrée dont elle vient (notée par resoudreImages) : un document figé à l'envoi garde
// cette valeur, jamais une adresse signée (valable 7 jours) ni le repli (retiré plus tard).
const origines = new Map();
export const oublierAdresses = () => {
  signees.clear();
  origines.clear();
};
// Les chemins à signer : jamais signés, ou signés depuis plus de six jours (une adresse vaut sept jours).
export const cheminsASigner = (chemins, maintenant = Date.now()) => chemins.filter((c) => !signees.has(c) || maintenant - signees.get(c).le > (DUREE_SIGNATURE_S - 24 * 3600) * 1000);

// L'adresse à afficher pour une valeur enregistrée : un ancien chemin « assets/… » passe par REPLI_ANCIENS, le reste est tel quel.
export const adresseRepli = (v) => (typeof v === "string" && v.startsWith(PREFIXE_ANCIEN) ? REPLI_ANCIENS + v.slice(PREFIXE_ANCIEN.length) : v);

// La valeur à enregistrer pour une image affichée : celle dont l'adresse vient, un repli redevient « assets/… », le reste est tel quel.
export function imageEnregistree(v) {
  if (typeof v !== "string" || !v) return v;
  if (origines.has(v)) return origines.get(v);
  return v.startsWith(REPLI_ANCIENS) ? PREFIXE_ANCIEN + v.slice(REPLI_ANCIENS.length) : v;
}
// L'adresse à afficher pour une image figée sur un document (devis, facture, facture fiduciaire) : l'adresse signée de la même image
// enregistrée si elle est connue, sinon le repli d'un ancien chemin. Un document envoyé avant le lot (« assets/qr-wise.png ») garde son QR.
export function imageAffichee(v) {
  const brut = imageEnregistree(v);
  if (typeof brut !== "string" || !brut) return brut;
  // La plus récente des adresses signées de cette image (une adresse se signe à nouveau avant d'expirer).
  let signee = "";
  for (const [url, origine] of origines) if (origine === brut && /^https?:/.test(url)) signee = url;
  return signee || adresseRepli(brut);
}

// Les chemins du Storage à signer pour des réglages enregistrés.
export function cheminsStockage(...reglages) {
  const out = new Set();
  for (const r of reglages) {
    const refs = r && r.images_stockage && typeof r.images_stockage === "object" ? r.images_stockage : {};
    for (const champ of CHAMPS_IMAGES) if (typeof refs[champ] === "string" && refs[champ]) out.add(refs[champ]);
  }
  return [...out];
}

// Des réglages complétés, avec l'adresse à afficher dans chaque champ d'image : le Storage s'il a son adresse signée, sinon le repli.
export function resoudreImages(r) {
  if (!r || typeof r !== "object") return r;
  const out = structuredClone(r);
  const refs = out.images_stockage && typeof out.images_stockage === "object" ? out.images_stockage : {};
  for (const champ of CHAMPS_IMAGES) {
    const v = lire(out, champ);
    const ref = refs[champ];
    const url = ref && signees.has(ref) ? signees.get(ref).url : "";
    const affichee = url || (typeof v === "string" && v ? adresseRepli(v) : v);
    if (affichee !== v) {
      ecrire(out, champ, affichee);
      if (typeof v === "string" && v) origines.set(affichee, v);
    }
  }
  if (out.paiement && Array.isArray(out.paiement.autres)) out.paiement.autres = out.paiement.autres.map((m) => (m && typeof m.qr_image === "string" ? { ...m, qr_image: adresseRepli(m.qr_image) } : m));
  return out;
}

// Avant l'enregistrement : chaque image inchangée retrouve sa valeur enregistrée ; une image changée ou retirée perd sa référence Storage.
export function deresoudreImages(valeur, brutAvant) {
  if (!valeur || typeof valeur !== "object") return valeur;
  const avant = brutAvant && typeof brutAvant === "object" ? brutAvant : {};
  const affichee = resoudreImages(avant);
  const out = structuredClone(valeur);
  const refs = { ...(avant.images_stockage && typeof avant.images_stockage === "object" ? avant.images_stockage : {}), ...(out.images_stockage && typeof out.images_stockage === "object" ? out.images_stockage : {}) };
  for (const champ of CHAMPS_IMAGES) {
    const v = lire(out, champ);
    // Une version restaurée de l'historique arrive avec la valeur enregistrée elle-même : inchangée aussi.
    if (v !== undefined && v === lire(affichee, champ) && lire(avant, champ) !== undefined) ecrire(out, champ, lire(avant, champ));
    else if (v !== lire(affichee, champ) && v !== lire(avant, champ)) delete refs[champ];
  }
  if (out.paiement && Array.isArray(out.paiement.autres)) {
    const anciens = (avant.paiement && Array.isArray(avant.paiement.autres) ? avant.paiement.autres : []);
    out.paiement.autres = out.paiement.autres.map((m) => {
      const a = m && anciens.find((x) => x && x.id === m.id);
      return a && typeof a.qr_image === "string" && m.qr_image === adresseRepli(a.qr_image) ? { ...m, qr_image: a.qr_image } : m;
    });
  }
  if (Object.keys(refs).length) out.images_stockage = refs;
  else delete out.images_stockage;
  return out;
}
