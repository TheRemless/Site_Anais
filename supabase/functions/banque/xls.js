// Lecture d'un classeur Excel 97-2003 (.xls, BIFF8), chiffré ou non, sans bibliothèque (01.12.2026, module Banque).
// Sert à l'export des relevés de banque en ligne (Krungthai Business et toute banque qui exporte du .xls) : la fonction « banque » le lit
// côté serveur, où le mot de passe du fichier est déchiffré, et seulement là.
// Ce que le fichier peut être : un conteneur OLE (CFB) qui porte un flux « Workbook » (ou « Book »), éventuellement chiffré en RC4
// CryptoAPI (FILEPASS version 2.2, 3.2 ou 4.2) ou en RC4 simple (version 1.1). Le chiffrement XOR d'Excel 95 est refusé.
// Rend la première feuille sous forme de grille de textes (lignes, colonnes), ce que lit releve.js. Les nombres sont rendus en texte.
// Aucune donnée n'est journalisée. Le mot de passe ne sort jamais de cette fonction ; il n'est pas gardé.
// Logique pure (Web Crypto pour SHA-1, MD5 écrit ici) : tournée par node dans tests/gestion-banque-xls.test.js.

export class ErreurXls extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const i32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
const PLAFOND_OCTETS = 8 * 1024 * 1024;

// ---- Conteneur OLE (Compound File Binary) ---------------------------------------------------------------------------------------
const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FIN_CHAINE = 0xfffffffe;

export function lireFluxCfb(octets, noms = ["Workbook", "Book"]) {
  const b = octets;
  if (!(b instanceof Uint8Array) || b.length < 512) throw new ErreurXls("format");
  if (b.length > PLAFOND_OCTETS) throw new ErreurXls("trop_gros");
  for (let i = 0; i < 8; i++) if (b[i] !== SIGNATURE[i]) throw new ErreurXls("format");
  const tailleSecteur = 1 << u16(b, 0x1e);
  const tailleMini = 1 << u16(b, 0x20);
  if (tailleSecteur !== 512 && tailleSecteur !== 4096) throw new ErreurXls("format");
  const nbFat = u32(b, 0x2c);
  const premierRep = u32(b, 0x30);
  const seuilMini = u32(b, 0x38);
  const premierMiniFat = u32(b, 0x3c);
  const premierDifat = u32(b, 0x44);
  const nbDifat = u32(b, 0x48);
  const secteur = (n) => {
    const o = (n + 1) * tailleSecteur;
    // Un secteur qui commence hors du fichier : format. Le dernier secteur peut être court (fichier non complété) ; lireChaine compte ce
    // qui manque et refuse un flux incomplet.
    if (n >= 0xfffffffa || o >= b.length) throw new ErreurXls("format");
    return o;
  };
  // Les secteurs de la FAT : 109 dans l'en-tête, la suite dans la chaîne DIFAT. Un fichier n'a pas plus de secteurs de FAT que de
  // secteurs, et la chaîne DIFAT ne repasse jamais par le même secteur (relecture R407-11 : sans ces bornes, un en-tête fabriqué
  // faisait tourner la boucle et grossir la liste sans fin).
  if (nbFat > Math.ceil(b.length / tailleSecteur)) throw new ErreurXls("format");
  const secteursFat = [];
  for (let i = 0; i < 109 && secteursFat.length < nbFat; i++) secteursFat.push(u32(b, 0x4c + i * 4));
  let d = premierDifat;
  const difatVus = new Set();
  for (let k = 0; k < nbDifat && d !== FIN_CHAINE && secteursFat.length < nbFat; k++) {
    if (difatVus.has(d)) throw new ErreurXls("format");
    difatVus.add(d);
    const o = secteur(d);
    const parSecteur = tailleSecteur / 4 - 1;
    for (let i = 0; i < parSecteur && secteursFat.length < nbFat; i++) secteursFat.push(u32(b, o + i * 4));
    d = u32(b, o + parSecteur * 4);
  }
  const fat = [];
  for (const s of secteursFat) {
    const o = secteur(s);
    for (let i = 0; i < tailleSecteur / 4; i++) fat.push(o + i * 4 + 4 <= b.length ? u32(b, o + i * 4) : FIN_CHAINE);
  }
  const chaine = (depart, table) => {
    const liste = [];
    const vus = new Set();
    for (let s = depart; s !== FIN_CHAINE && s < table.length; s = table[s]) {
      if (vus.has(s)) throw new ErreurXls("format");
      vus.add(s);
      liste.push(s);
    }
    return liste;
  };
  const lireChaine = (depart, taille) => {
    const sortie = new Uint8Array(taille);
    let p = 0;
    for (const s of chaine(depart, fat)) {
      if (p >= taille) break;
      const o = secteur(s);
      const n = Math.min(tailleSecteur, taille - p, Math.max(0, b.length - o));
      sortie.set(b.subarray(o, o + n), p);
      p += n;
    }
    if (p < taille) throw new ErreurXls("format");
    return sortie;
  };
  // Le répertoire : entrées de 128 octets.
  const rep = [];
  for (const s of chaine(premierRep, fat)) {
    const o = secteur(s);
    for (let i = 0; i < tailleSecteur / 128; i++) {
      const e = o + i * 128;
      if (e + 128 > b.length) break;
      const lnom = u16(b, e + 0x40);
      let nom = "";
      for (let k = 0; k + 2 < lnom && k < 64; k += 2) nom += String.fromCharCode(u16(b, e + k));
      rep.push({ nom, type: b[e + 0x42], depart: u32(b, e + 0x74), taille: u32(b, e + 0x78) });
    }
  }
  const racine = rep.find((x) => x.type === 5);
  const entree = rep.find((x) => x.type === 2 && noms.includes(x.nom));
  if (!entree) {
    if (rep.some((x) => x.nom === "EncryptionInfo" || x.nom === "EncryptedPackage")) throw new ErreurXls("xlsx_chiffre");
    throw new ErreurXls("format");
  }
  if (entree.taille > PLAFOND_OCTETS) throw new ErreurXls("trop_gros");
  if (entree.taille >= seuilMini) return lireChaine(entree.depart, entree.taille);
  // Petit flux : dans le mini-flux de la racine, découpé en secteurs de 64 octets.
  if (!racine) throw new ErreurXls("format");
  const miniFlux = lireChaine(racine.depart, racine.taille);
  const miniFat = [];
  for (const s of chaine(premierMiniFat, fat)) {
    const o = secteur(s);
    for (let i = 0; i < tailleSecteur / 4; i++) miniFat.push(u32(b, o + i * 4));
  }
  const sortie = new Uint8Array(entree.taille);
  let p = 0;
  for (const s of chaine(entree.depart, miniFat)) {
    if (p >= entree.taille) break;
    const n = Math.min(tailleMini, entree.taille - p);
    sortie.set(miniFlux.subarray(s * tailleMini, s * tailleMini + n), p);
    p += n;
  }
  if (p < entree.taille) throw new ErreurXls("format");
  return sortie;
}

// ---- Chiffrement ----------------------------------------------------------------------------------------------------------------
function rc4(cle) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + cle[i % cle.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let i = 0;
  let j = 0;
  return (donnees) => {
    const sortie = new Uint8Array(donnees.length);
    for (let k = 0; k < donnees.length; k++) {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      sortie[k] = donnees[k] ^ s[(s[i] + s[j]) & 255];
    }
    return sortie;
  };
}

const concat = (...parts) => {
  const n = parts.reduce((t, p) => t + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const le32 = (n) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
const utf16 = (texte) => {
  const out = new Uint8Array(texte.length * 2);
  for (let i = 0; i < texte.length; i++) {
    out[i * 2] = texte.charCodeAt(i) & 255;
    out[i * 2 + 1] = texte.charCodeAt(i) >>> 8;
  }
  return out;
};
const sha1 = async (x) => new Uint8Array(await crypto.subtle.digest("SHA-1", x));
const egaux = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// MD5 (RFC 1321), pour le RC4 simple d'Excel 97 (FILEPASS 1.1). Web Crypto ne le fournit pas.
function md5(octets) {
  const K = new Uint32Array(64).map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
  const R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = octets.length;
  const total = ((n + 8) >>> 6) * 64 + 64;
  const m = new Uint8Array(total);
  m.set(octets);
  m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 4; i++) m[total - 8 + i] = (bits >>> (8 * i)) & 255;
  m[total - 4] = Math.floor(bits / 2 ** 32) & 255;
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  for (let o = 0; o < total; o += 64) {
    const M = new Uint32Array(16);
    for (let i = 0; i < 16; i++) M[i] = u32(m, o + i * 4);
    let [A, B, C, D] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) [F, g] = [(B & C) | (~B & D), i];
      else if (i < 32) [F, g] = [(D & B) | (~D & C), (5 * i + 1) % 16];
      else if (i < 48) [F, g] = [B ^ C ^ D, (3 * i + 5) % 16];
      else [F, g] = [C ^ (B | ~D), (7 * i) % 16];
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const r = R[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << r) | (F >>> (32 - r)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  return concat(le32(a0), le32(b0), le32(c0), le32(d0));
}

// Lit l'en-tête FILEPASS et rend une fabrique de clés par bloc de 1 024 octets, après avoir vérifié le mot de passe.
async function preparerCles(fp, motDePasse) {
  const type = u16(fp, 0);
  if (type === 0) throw new ErreurXls("chiffrement_non_pris");
  const vMaj = u16(fp, 2);
  const vMin = u16(fp, 4);
  if (vMaj === 1 && vMin === 1) {
    // RC4 simple : sel, vérificateur et son empreinte (16 octets chacun), clé de 40 bits tirée de MD5.
    const sel = fp.subarray(6, 22);
    const verif = fp.subarray(22, 38);
    const empreinte = fp.subarray(38, 54);
    const h0 = md5(utf16(motDePasse.slice(0, 255))).subarray(0, 5);
    const tampon = new Uint8Array(21 * 16);
    for (let i = 0; i < 16; i++) tampon.set(concat(h0, sel), i * 21);
    const intermediaire = md5(tampon).subarray(0, 5);
    const cle = (bloc) => md5(concat(intermediaire, le32(bloc)));
    const r = rc4(cle(0));
    const v = r(verif);
    if (!egaux(md5(v), r(empreinte))) throw new ErreurXls("mot_de_passe");
    return cle;
  }
  if ((vMaj === 2 || vMaj === 3 || vMaj === 4) && vMin === 2) {
    // RC4 CryptoAPI : EncryptionHeader (taille donnée), puis EncryptionVerifier.
    const tailleEntete = u32(fp, 10);
    const entete = 14;
    const tailleCle = u32(fp, entete + 16) || 40;
    if (tailleCle % 8 || tailleCle < 40 || tailleCle > 128) throw new ErreurXls("chiffrement_non_pris");
    const v = entete + tailleEntete;
    const tailleSel = u32(fp, v);
    if (tailleSel !== 16 || v + 4 + 16 + 16 + 4 + 20 > fp.length) throw new ErreurXls("format");
    const sel = fp.subarray(v + 4, v + 20);
    const verif = fp.subarray(v + 20, v + 36);
    const tailleEmpreinte = u32(fp, v + 36);
    const empreinte = fp.subarray(v + 40, v + 40 + Math.max(20, tailleEmpreinte));
    const h0 = await sha1(concat(sel, utf16(motDePasse.slice(0, 255))));
    const cle = async (bloc) => {
      const h = (await sha1(concat(h0, le32(bloc)))).subarray(0, tailleCle / 8);
      // Une clé de 40 bits est complétée à 128 bits par des zéros (MS-OFFCRYPTO 2.3.5.2).
      return tailleCle === 40 ? concat(h, new Uint8Array(11)) : h;
    };
    const r = rc4(await cle(0));
    const clair = r(verif);
    const attendu = r(empreinte).subarray(0, 20);
    if (!egaux(await sha1(clair), attendu)) throw new ErreurXls("mot_de_passe");
    return cle;
  }
  throw new ErreurXls("chiffrement_non_pris");
}

// Enregistrements jamais chiffrés (MS-XLS 2.2.10) : BOF, FILEPASS, USREXCL, FILELOCK, INTERFACEHDR, RRDINFO, RRDHEAD.
const EN_CLAIR = new Set([0x0809, 0x002f, 0x0194, 0x0195, 0x00e1, 0x0196, 0x0138]);
const BOUNDSHEET = 0x0085;

// Rend le flux du classeur en clair. Sans FILEPASS : tel quel. Avec : il faut le mot de passe.
export async function dechiffrerClasseur(flux, motDePasse) {
  // Le FILEPASS suit le premier BOF.
  if (flux.length < 8 || u16(flux, 0) !== 0x0809) throw new ErreurXls("format");
  let p = 4 + u16(flux, 2);
  if (p + 4 > flux.length || u16(flux, p) !== 0x002f) return { flux, chiffre: false };
  if (typeof motDePasse !== "string" || !motDePasse) throw new ErreurXls("mot_de_passe_manquant");
  const fp = flux.subarray(p + 4, p + 4 + u16(flux, p + 2));
  const cle = await preparerCles(fp, motDePasse);
  // Le flot RC4 se compte depuis le début du flux, par blocs de 1 024 octets ; les en-têtes et les parties en clair le consomment aussi.
  const masque = new Uint8Array(flux.length);
  p = 0;
  while (p + 4 <= flux.length) {
    const type = u16(flux, p);
    const taille = u16(flux, p + 2);
    const debut = p + 4;
    const fin = Math.min(debut + taille, flux.length);
    if (!EN_CLAIR.has(type)) for (let k = type === BOUNDSHEET ? debut + 4 : debut; k < fin; k++) masque[k] = 1;
    p = fin;
  }
  const sortie = flux.slice();
  for (let bloc = 0; bloc * 1024 < flux.length; bloc++) {
    const r = rc4(await cle(bloc));
    const o = bloc * 1024;
    const clair = r(flux.subarray(o, Math.min(o + 1024, flux.length)));
    for (let k = 0; k < clair.length; k++) if (masque[o + k]) sortie[o + k] = clair[k];
  }
  return { flux: sortie, chiffre: true };
}

// ---- Enregistrements BIFF8 ------------------------------------------------------------------------------------------------------
function* enregistrements(flux) {
  let p = 0;
  while (p + 4 <= flux.length) {
    const type = u16(flux, p);
    const taille = u16(flux, p + 2);
    yield { type, donnees: flux.subarray(p + 4, Math.min(p + 4 + taille, flux.length)) };
    p += 4 + taille;
  }
}

// Lecteur qui traverse les CONTINUE d'une table de chaînes (SST) : à chaque nouveau morceau, une chaîne en cours reprend avec un octet
// d'options qui dit si les caractères sont sur un ou deux octets.
class Lecteur {
  constructor(morceaux) {
    this.m = morceaux;
    this.i = 0;
    this.p = 0;
  }
  get reste() {
    return this.m[this.i] ? this.m[this.i].length - this.p : 0;
  }
  avancer() {
    if (this.reste <= 0 && this.i < this.m.length - 1) {
      this.i++;
      this.p = 0;
      return true;
    }
    return false;
  }
  octet() {
    if (this.reste <= 0 && !this.avancer()) throw new ErreurXls("format");
    return this.m[this.i][this.p++];
  }
  u16() {
    return this.octet() | (this.octet() << 8);
  }
  u32() {
    return this.u16() + this.u16() * 65536;
  }
  sauter(n) {
    for (let k = 0; k < n; k++) this.octet();
  }
  chaine() {
    const n = this.u16();
    let options = this.octet();
    const riche = options & 8 ? this.u16() : 0;
    const etendu = options & 4 ? this.u32() : 0;
    let texte = "";
    for (let k = 0; k < n; k++) {
      if (this.reste <= 0) {
        this.avancer();
        options = this.octet();
      }
      texte += String.fromCharCode(options & 1 ? this.u16() : this.octet());
    }
    this.sauter(riche * 4 + etendu);
    return texte;
  }
}

function chaineSimple(d, o) {
  const n = u16(d, o);
  const options = d[o + 2];
  let texte = "";
  for (let k = 0; k < n; k++) texte += String.fromCharCode(options & 1 ? u16(d, o + 3 + k * 2) : d[o + 3 + k]);
  return texte;
}

function rk(v) {
  const centieme = v & 1;
  let x;
  if (v & 2) x = v >> 2;
  else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(0, (v & 0xfffffffc) >>> 0);
    buf.setUint32(4, 0);
    x = buf.getFloat64(0);
  }
  return centieme ? x / 100 : x;
}
const texteNombre = (x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 1e6) / 1e6));

// Rend { feuille, lignes } : le nom de la première feuille et sa grille de textes (cellules vides : "").
export function lireFeuille(flux) {
  const sst = [];
  const morceauxSst = [];
  const feuilles = [];
  let enSst = false;
  let profondeur = 0;
  let feuille = -1;
  let fini = false;
  const cellules = new Map();
  const poser = (l, c, v) => {
    if (l > 20000 || c > 255) return;
    cellules.set(l * 256 + c, v);
  };
  for (const { type, donnees: d } of enregistrements(flux)) {
    if (type === 0x003c && enSst) {
      morceauxSst.push(d);
      continue;
    }
    if (enSst) {
      const lecteur = new Lecteur(morceauxSst);
      lecteur.sauter(4);
      const n = lecteur.u32();
      for (let k = 0; k < n && k < 200000; k++) sst.push(lecteur.chaine());
      enSst = false;
    }
    if (type === 0x0809) {
      profondeur++;
      if (u16(d, 2) === 0x0010 && feuille === -1 && !fini) feuille = profondeur;
      continue;
    }
    if (type === 0x000a) {
      if (feuille === profondeur) {
        fini = true;
        feuille = -2;
      }
      profondeur--;
      continue;
    }
    if (type === 0x00fc) {
      enSst = true;
      morceauxSst.push(d);
      continue;
    }
    if (type === BOUNDSHEET) {
      // ShortXLUnicodeString : longueur sur un octet, puis l'octet d'options.
      const n = d[6];
      let nom = "";
      for (let k = 0; k < n; k++) nom += String.fromCharCode(d[7] & 1 ? u16(d, 8 + k * 2) : d[8 + k]);
      feuilles.push(nom);
      continue;
    }
    if (feuille !== profondeur || feuille < 0) continue;
    if (type === 0x00fd) poser(u16(d, 0), u16(d, 2), sst[u32(d, 6)] ?? "");
    else if (type === 0x0204) poser(u16(d, 0), u16(d, 2), chaineSimple(d, 6));
    else if (type === 0x0203) poser(u16(d, 0), u16(d, 2), texteNombre(new DataView(d.buffer, d.byteOffset + 6, 8).getFloat64(0, true)));
    else if (type === 0x027e) poser(u16(d, 0), u16(d, 2), texteNombre(rk(i32(d, 6))));
    else if (type === 0x00bd) {
      const l = u16(d, 0);
      const premiere = u16(d, 2);
      const nb = (d.length - 6) / 6;
      for (let k = 0; k < nb; k++) poser(l, premiere + k, texteNombre(rk(i32(d, 4 + k * 6 + 2))));
    }
  }
  let maxL = -1;
  let maxC = -1;
  for (const k of cellules.keys()) {
    maxL = Math.max(maxL, Math.floor(k / 256));
    maxC = Math.max(maxC, k % 256);
  }
  const lignes = [];
  for (let l = 0; l <= maxL; l++) {
    const ligne = [];
    for (let c = 0; c <= maxC; c++) ligne.push(cellules.get(l * 256 + c) ?? "");
    lignes.push(ligne);
  }
  return { feuille: feuilles[0] || "", lignes };
}

// Tout en un : octets du fichier (Uint8Array) et mot de passe éventuel → { feuille, lignes, chiffre }.
export async function lireXls(octets, motDePasse) {
  const brut = lireFluxCfb(octets);
  const { flux, chiffre } = await dechiffrerClasseur(brut, motDePasse);
  return { ...lireFeuille(flux), chiffre };
}

// Pour les tests seulement : le même RC4 CryptoAPI dans l'autre sens (le chiffrement et le déchiffrement sont la même opération).
export const _interne = { rc4, md5, sha1, utf16, le32, concat };
