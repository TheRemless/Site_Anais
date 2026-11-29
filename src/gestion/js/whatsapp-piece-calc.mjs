// Photo ou document joint depuis le champ de saisie WhatsApp (WA-01, médias, 29.11.2026) : la logique sans écran, testée par node --test
// (tests/gestion-whatsapp-piece.test.js). Mêmes limites que la fonction « whatsapp-envoi » (calc.js, pieceAcceptee), qui relit le vrai type
// dans les octets : l'écran ne fait que prévenir tôt.
// Doc Telnyx (send-messages) et Meta (image-messages, document-messages), lues le 29.11.2026 : une pièce par message, légende de 1 024
// octets ; image JPEG, PNG ou WebP fixe, 5 Mo, 4 096 px par côté ; documents PDF, Word, Excel, PowerPoint, texte.
import { N_ } from "./i18n.mjs";

export const IMAGE_MAX_OCTETS = 5 * 1024 * 1024;
export const DOCUMENT_MAX_OCTETS = 16 * 1024 * 1024;
export const IMAGE_MAX_PX = 4096;
export const LEGENDE_MAX_OCTETS = 1024;
const IMAGES = ["image/jpeg", "image/png", "image/webp"];
// Photos que le navigateur sait lire et qu'on réencode en JPEG avant l'envoi (iPhone : HEIC ; GIF fixe, BMP).
const IMAGES_A_CONVERTIR = ["image/heic", "image/heif", "image/gif", "image/bmp", "image/avif"];
const DOCUMENTS = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt"];
// Ce que propose le sélecteur de fichiers.
export const ACCEPTE = [...IMAGES, ...IMAGES_A_CONVERTIR, ".heic", ".heif", ...DOCUMENTS.map((x) => `.${x}`)].join(",");

const extDe = (nom) => (String(nom || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/) || [])[1] || "";

// Rend { genre: "image" | "document", convertir, erreur } pour un fichier choisi, déposé ou collé. `erreur` : « type_non_pris » ou
// « fichier_trop_gros » (une photo trop lourde est réduite, elle ne l'est jamais : seule la limite d'un document bloque ici).
export function natureFichier({ name = "", type = "", size = 0 } = {}) {
  const ext = extDe(name);
  const mime = String(type || "").toLowerCase();
  if (IMAGES.includes(mime) || ["jpg", "jpeg", "png", "webp"].includes(ext)) return { genre: "image", convertir: false };
  if (IMAGES_A_CONVERTIR.includes(mime) || ["heic", "heif", "gif", "bmp", "avif"].includes(ext)) return { genre: "image", convertir: true };
  if (DOCUMENTS.includes(ext)) return size > DOCUMENT_MAX_OCTETS ? { genre: "document", erreur: "fichier_trop_gros" } : { genre: "document", convertir: false };
  return { erreur: "type_non_pris" };
}
// Une photo part telle quelle si elle est déjà dans les clous ; sinon elle est réduite et réencodée en JPEG.
export const doitReduire = ({ size = 0, largeur = 0, hauteur = 0, convertir = false } = {}) => convertir || size > IMAGE_MAX_OCTETS || largeur > IMAGE_MAX_PX || hauteur > IMAGE_MAX_PX;
// Dimensions après réduction : le plus grand côté à `max` px au plus, proportions gardées.
export function dimensionsReduites(largeur, hauteur, max = 2560) {
  const l = Math.max(1, Math.round(Number(largeur) || 1));
  const h = Math.max(1, Math.round(Number(hauteur) || 1));
  const k = Math.min(1, max / Math.max(l, h));
  return { largeur: Math.max(1, Math.round(l * k)), hauteur: Math.max(1, Math.round(h * k)) };
}
// La légende tient-elle (1 024 octets en UTF-8) ?
export const octetsTexte = (t) => new TextEncoder().encode(String(t || "")).length;
export const legendeTropLongue = (t) => octetsTexte(String(t || "").trim()) > LEGENDE_MAX_OCTETS;
// Taille lisible : « 840 Ko », « 2,4 Mo ».
export function tailleLisible(octets, langue = "fr") {
  const n = Number(octets) || 0;
  const virgule = (x) => (langue === "fr" ? String(x).replace(".", ",") : String(x));
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} ${langue === "fr" ? "Ko" : "KB"}`;
  return `${virgule((n / (1024 * 1024)).toFixed(1))} ${langue === "fr" ? "Mo" : "MB"}`;
}
// Le premier fichier d'un dépôt ou d'un collage (une pièce par message, comme WhatsApp via Telnyx) et combien sont ignorés.
export function premierFichier(liste) {
  const tous = Array.from(liste || []).filter((f) => f && typeof f === "object" && "name" in f);
  return { fichier: tous[0] || null, ignores: Math.max(0, tous.length - 1) };
}
// Messages d'erreur de la fonction pour une pièce.
export const ERREURS_PIECE = {
  type_non_pris: N_("Ce type de fichier ne part pas sur WhatsApp. Photos JPEG, PNG ou WebP ; documents PDF, Word, Excel, PowerPoint ou texte."),
  fichier_trop_gros: N_("Fichier trop lourd : 16 Mo au plus pour un document, 5 Mo pour une photo."),
  fichier_invalide: N_("Fichier illisible. Rien n'est parti."),
  image_invalide: N_("Photo illisible. Rien n'est parti."),
  image_trop_grosse: N_("Photo trop lourde : 5 Mo au plus. Rien n'est parti."),
  image_trop_grande: N_("Photo trop grande : 4 096 px au plus par côté. Rien n'est parti."),
  legende_trop_longue: N_("Légende trop longue : 1 024 caractères au plus avec une pièce jointe."),
  trop_lent: N_("L'envoi du fichier a pris trop de temps. Rien n'est parti : réessayez sur un meilleur réseau."),
  coexistence_inactive: N_("Le numéro WhatsApp n'est pas relié à Gestion pour l'instant. Rien n'est parti."),
};
