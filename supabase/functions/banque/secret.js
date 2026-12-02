// Mot de passe des fichiers d'un compte bancaire (module Banque, 01.12.2026) : chiffré ici en AES-GCM, puis rangé dans
// banque_comptes_secrets. La base ne voit jamais le mot de passe en clair et ne garde pas la clé.
// La clé est dérivée (HKDF-SHA256, libellé propre à cet usage) de la clé de service de la fonction (SUPABASE_SERVICE_ROLE_KEY) :
// aucun secret de plus à poser, et la clé de service ne quitte jamais le serveur. Si la clé de service change, les mots de passe
// gardés ne se déchiffrent plus : l'écran le dit (« secret_illisible ») et la personne le saisit de nouveau.
// Le compte (son identifiant) entre dans les données authentifiées : un chiffré recopié sur un autre compte ne se déchiffre pas.
// Rien n'est journalisé. Logique pure (Web Crypto), testée par tests/gestion-banque-xls.test.js.

const b64 = {
  vers: (octets) => btoa(String.fromCharCode(...octets)),
  depuis: (texte) => Uint8Array.from(atob(texte), (c) => c.charCodeAt(0)),
};
const SEL = new TextEncoder().encode("gestion-banque");

async function deriver(cleService, usage, algo, usages) {
  const brut = new TextEncoder().encode(String(cleService || ""));
  if (brut.length < 32) throw new Error("cle_absente");
  const base = await crypto.subtle.importKey("raw", brut, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: SEL, info: new TextEncoder().encode(usage) }, base, algo, false, usages);
}

// Clé AES-GCM des mots de passe, dérivée de la clé de service.
export const cleDepuis = (cleService) => deriver(cleService, "mot-de-passe-fichiers-v1", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]);

export const motDePasseValide = (x) => typeof x === "string" && x.length >= 1 && x.length <= 255 && !/[\u0000-\u001f]/.test(x);

export async function chiffrerMotDePasse(cle, compteId, motDePasse) {
  if (!motDePasseValide(motDePasse)) throw new Error("mot_de_passe_invalide");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(compteId) }, cle, new TextEncoder().encode(motDePasse)));
  return `v1.${b64.vers(iv)}.${b64.vers(chiffre)}`;
}

export async function dechiffrerMotDePasse(cle, compteId, texte) {
  const [v, iv, chiffre] = String(texte || "").split(".");
  if (v !== "v1" || !iv || !chiffre) throw new Error("secret_illisible");
  const clair = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64.depuis(iv), additionalData: new TextEncoder().encode(compteId) }, cle, b64.depuis(chiffre));
  return new TextDecoder().decode(clair);
}

// Sceau HMAC-SHA256 (hexadécimal) d'un texte, avec une clé dérivée à part : la lecture d'un PDF faite à l'aperçu revient intacte à l'import.
export async function sceller(cleService, texte) {
  const cle = await deriver(cleService, "sceau-lecture-pdf-v1", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(texte)));
  return [...sig].map((x) => x.toString(16).padStart(2, "0")).join("");
}
