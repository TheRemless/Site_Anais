// Mot de passe des fichiers d'un compte bancaire (module Banque, 01.12.2026) : chiffré ici en AES-GCM avec la clé BANQUE_CLE_SECRETS
// (32 octets en base64, secret de la fonction, classé « plateforme »), puis rangé dans banque_comptes_secrets. La base ne voit jamais le
// mot de passe en clair et ne garde pas la clé. Le compte (son identifiant) entre dans les données authentifiées : un chiffré recopié sur
// un autre compte ne se déchiffre pas. Rien n'est journalisé. Logique pure (Web Crypto), testée par tests/gestion-banque-xls.test.js.

const b64 = {
  vers: (octets) => btoa(String.fromCharCode(...octets)),
  depuis: (texte) => Uint8Array.from(atob(texte), (c) => c.charCodeAt(0)),
};

export async function cleDepuis(secretB64) {
  let brut;
  try {
    brut = b64.depuis(String(secretB64 || ""));
  } catch {
    brut = new Uint8Array();
  }
  if (brut.length !== 32) throw new Error("cle_absente");
  return crypto.subtle.importKey("raw", brut, "AES-GCM", false, ["encrypt", "decrypt"]);
}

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

// Sceau HMAC-SHA256 (hexadécimal) d'un texte, avec la même clé : la lecture d'un PDF faite à l'aperçu revient intacte à l'import.
export async function sceller(secretB64, texte) {
  let brut;
  try {
    brut = b64.depuis(String(secretB64 || ""));
  } catch {
    brut = new Uint8Array();
  }
  if (brut.length !== 32) throw new Error("cle_absente");
  // Clé dérivée (SHA-256 du libellé et de la clé) : la clé du chiffrement AES n'est pas réutilisée telle quelle pour le sceau.
  const derivee = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array([...new TextEncoder().encode("banque-sceau-v1"), ...brut])));
  const cle = await crypto.subtle.importKey("raw", derivee, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(texte)));
  return [...sig].map((x) => x.toString(16).padStart(2, "0")).join("");
}
