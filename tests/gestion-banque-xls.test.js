// Module Banque : lecture d'un classeur .xls (BIFF8) chiffré en RC4 CryptoAPI, comme l'export de Krungthai Business, et chiffrement du mot
// de passe des fichiers (secret.js). Le classeur est fabriqué ici, avec des données inventées : conteneur OLE, enregistrements BIFF8, table
// de chaînes, FILEPASS 4.2. Le vrai relevé ne sert jamais de jeu d'essai (données bancaires).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const charger = () => import("../supabase/functions/banque/xls.js");
const chargerSecret = () => import("../supabase/functions/banque/secret.js");

const u16 = (n) => Buffer.from([n & 255, (n >> 8) & 255]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const rec = (type, data) => Buffer.concat([u16(type), u16(data.length), data]);
const sha1 = (b) => crypto.createHash("sha1").update(b).digest();
const utf16 = (s) => Buffer.from(s, "utf16le");
// RC4 écrit ici, à part de celui du code (OpenSSL 3 ne le fournit plus) : le test ne réutilise pas ce qu'il vérifie.
function rc4(cle, donnees) {
  const S = [...Array(256).keys()];
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + S[i] + cle[i % cle.length]) & 255;
    [S[i], S[j]] = [S[j], S[i]];
  }
  const out = Buffer.alloc(donnees.length);
  for (let k = 0, i = 0, j = 0; k < donnees.length; k++) {
    i = (i + 1) & 255;
    j = (j + S[i]) & 255;
    [S[i], S[j]] = [S[j], S[i]];
    out[k] = donnees[k] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}

// Une chaîne BIFF8 non compressée (caractères sur deux octets) : thaï compris.
const chaine = (s) => Buffer.concat([u16(s.length), Buffer.from([1]), utf16(s)]);

// Le flux « Workbook » en clair. Avec `mdp`, un FILEPASS RC4 CryptoAPI 4.2 (clé de 40 bits) dont le vérificateur est chiffré pour ce mot de passe.
function classeur(lignes, { mdp = null, bourrage = 5000 } = {}) {
  const textes = [];
  const index = new Map();
  const cellules = [];
  lignes.forEach((l, r) => l.forEach((v, c) => {
    if (v === "") return;
    if (!index.has(v)) (index.set(v, textes.length), textes.push(v));
    cellules.push(rec(0x00fd, Buffer.concat([u16(r), u16(c), u16(0), u32(index.get(v))])));
  }));
  const bof = (dt) => rec(0x0809, Buffer.concat([u16(0x0600), u16(dt), Buffer.alloc(12)]));
  let filepass = Buffer.alloc(0);
  if (mdp) {
    const sel = crypto.randomBytes(16);
    const verif = crypto.randomBytes(16);
    const h0 = sha1(Buffer.concat([sel, utf16(mdp)]));
    const cle = Buffer.concat([sha1(Buffer.concat([h0, u32(0)])).subarray(0, 5), Buffer.alloc(11)]);
    const chiffre = rc4(cle, Buffer.concat([verif, sha1(verif)]));
    const entete = Buffer.concat([u32(0), u32(0), u32(0x6801), u32(0x8004), u32(40), u32(1), u32(0), u32(0), utf16("Microsoft Base Cryptographic Provider v1.0\0")]);
    const info = Buffer.concat([u16(4), u16(2), u32(0), u32(entete.length), entete, u32(16), sel, chiffre.subarray(0, 16), u32(20), chiffre.subarray(16)]);
    filepass = rec(0x002f, Buffer.concat([u16(1), info]));
  }
  const sst = rec(0x00fc, Buffer.concat([u32(textes.length), u32(textes.length), ...textes.map(chaine)]));
  const filler = rec(0x00e2, Buffer.alloc(0));
  const bourre = rec(0x00ef, Buffer.alloc(bourrage));
  // BOUNDSHEET : lbPlyPos (position du BOF de la feuille) en clair, le reste chiffré.
  const nomFeuille = Buffer.concat([Buffer.from([7, 0]), Buffer.from("Releve0", "latin1")]);
  const tailleBound = 4 + 4 + 2 + nomFeuille.length;
  const avant = Buffer.concat([bof(0x0005), filepass, filler]);
  const posFeuille = avant.length + tailleBound + sst.length + bourre.length + 4;
  const bound = rec(0x0085, Buffer.concat([u32(posFeuille), u16(0), nomFeuille]));
  const globals = Buffer.concat([avant, bound, sst, bourre, rec(0x000a, Buffer.alloc(0))]);
  assert.equal(globals.length, posFeuille);
  return Buffer.concat([globals, bof(0x0010), ...cellules, rec(0x000a, Buffer.alloc(0))]);
}

// Chiffre le flux comme Excel : flot RC4 par blocs de 1 024 octets depuis le début, en sautant les en-têtes et les enregistrements en clair.
function chiffrer(flux, mdp) {
  const p0 = 4 + flux.readUInt16LE(2);
  const fp = flux.subarray(p0 + 4, p0 + 4 + flux.readUInt16LE(p0 + 2));
  const tailleEntete = fp.readUInt32LE(10);
  const sel = fp.subarray(14 + tailleEntete + 4, 14 + tailleEntete + 20);
  const h0 = sha1(Buffer.concat([sel, utf16(mdp)]));
  const masque = Buffer.alloc(flux.length);
  for (let p = 0; p + 4 <= flux.length; ) {
    const type = flux.readUInt16LE(p);
    const n = flux.readUInt16LE(p + 2);
    if (![0x0809, 0x002f, 0x0194, 0x0195, 0x00e1, 0x0196, 0x0138].includes(type)) for (let k = p + 4 + (type === 0x0085 ? 4 : 0); k < p + 4 + n; k++) masque[k] = 1;
    p += 4 + n;
  }
  const sortie = Buffer.from(flux);
  for (let bloc = 0; bloc * 1024 < flux.length; bloc++) {
    const cle = Buffer.concat([sha1(Buffer.concat([h0, u32(bloc)])).subarray(0, 5), Buffer.alloc(11)]);
    const flot = rc4(cle, Buffer.alloc(1024));
    for (let k = 0; k < 1024 && bloc * 1024 + k < flux.length; k++) if (masque[bloc * 1024 + k]) sortie[bloc * 1024 + k] ^= flot[k];
  }
  return sortie;
}

// Conteneur OLE minimal : en-tête, un secteur de FAT, un secteur de répertoire, le flux en secteurs de 512 octets (≥ 4 096 octets).
function cfb(flux, nom = "Workbook") {
  const n = Math.ceil(flux.length / 512);
  assert.ok(n + 2 <= 128, "une seule page de FAT suffit");
  const fat = Buffer.alloc(512, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(0xfffffffe, 4);
  for (let i = 0; i < n; i++) fat.writeUInt32LE(i === n - 1 ? 0xfffffffe : 3 + i, (2 + i) * 4);
  const entree = (nomE, type, depart, taille) => {
    const e = Buffer.alloc(128);
    utf16(`${nomE}\0`).copy(e, 0);
    e.writeUInt16LE((nomE.length + 1) * 2, 0x40);
    e[0x42] = type;
    e.writeUInt32LE(0xffffffff, 0x44);
    e.writeUInt32LE(0xffffffff, 0x48);
    e.writeUInt32LE(type === 5 ? 1 : 0xffffffff, 0x4c);
    e.writeUInt32LE(depart, 0x74);
    e.writeUInt32LE(taille, 0x78);
    return e;
  };
  const rep = Buffer.concat([entree("Root Entry", 5, 0xfffffffe, 0), entree(nom, 2, 2, flux.length), Buffer.alloc(256)]);
  const tete = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(tete);
  tete.writeUInt16LE(0x3e, 0x18);
  tete.writeUInt16LE(3, 0x1a);
  tete.writeUInt16LE(0xfffe, 0x1c);
  tete.writeUInt16LE(9, 0x1e);
  tete.writeUInt16LE(6, 0x20);
  tete.writeUInt32LE(1, 0x2c);
  tete.writeUInt32LE(1, 0x30);
  tete.writeUInt32LE(4096, 0x38);
  tete.writeUInt32LE(0xfffffffe, 0x3c);
  tete.writeUInt32LE(0xfffffffe, 0x44);
  for (let i = 0; i < 109; i++) tete.writeUInt32LE(i === 0 ? 0 : 0xffffffff, 0x4c + i * 4);
  const corps = Buffer.alloc(n * 512);
  flux.copy(corps);
  return new Uint8Array(Buffer.concat([tete, fat, rep, corps]));
}

const GRILLE = [
  ["Account Statement", "", ""],
  ["Account Name", "SOCIETE ESSAI", ""],
  ["Account Number", "XXX-X-XX123-4", ""],
  ["Statement Period", "11/2026", ""],
  ["Description", "Montant", "บัญชี"],
  ["TR to 7000000001 ESSAI", "-1,250.00", "ok"],
];

test("xls : un classeur chiffré se lit avec le bon mot de passe, cellule par cellule (thaï compris)", async () => {
  const { lireXls } = await charger();
  const mdp = "Essai-42";
  const octets = cfb(chiffrer(classeur(GRILLE, { mdp }), mdp));
  const lu = await lireXls(octets, mdp);
  assert.equal(lu.chiffre, true);
  assert.equal(lu.feuille, "Releve0");
  assert.deepEqual(lu.lignes, GRILLE);
});

test("xls : mauvais mot de passe ou mot de passe absent, refus nommé", async () => {
  const { lireXls } = await charger();
  const octets = cfb(chiffrer(classeur(GRILLE, { mdp: "Essai-42" }), "Essai-42"));
  await assert.rejects(lireXls(octets, "autre"), (e) => e.code === "mot_de_passe");
  await assert.rejects(lireXls(octets), (e) => e.code === "mot_de_passe_manquant");
});

test("xls : un classeur sans chiffrement se lit sans mot de passe", async () => {
  const { lireXls } = await charger();
  const lu = await lireXls(cfb(classeur(GRILLE)));
  assert.equal(lu.chiffre, false);
  assert.deepEqual(lu.lignes, GRILLE);
});

test("xls : un fichier qui n'est pas un conteneur OLE est refusé, sans lecture au-delà", async () => {
  const { lireXls } = await charger();
  await assert.rejects(lireXls(new Uint8Array(600)), (e) => e.code === "format");
  await assert.rejects(lireXls(new Uint8Array([0x25, 0x50, 0x44, 0x46])), (e) => e.code === "format");
});

// Relecture R407-11 : un en-tête fabriqué (chaîne DIFAT qui boucle sur elle-même, nombre de secteurs de FAT démesuré) est refusé tout de
// suite. Lancé dans un processus à part, coupé au bout de 20 secondes : avant la correction, la lecture tournait sans fin.
test("xls : chaîne DIFAT qui boucle et nombre de secteurs de FAT démesuré refusés aussitôt (R407-11)", () => {
  const { spawnSync } = require("node:child_process");
  const chemin = require("node:path").resolve(__dirname, "../supabase/functions/banque/xls.js");
  const script = `
    const { lireFluxCfb } = await import(${JSON.stringify("file://" + chemin)});
    const fichier = (secteurs, nbFat) => {
      const b = new Uint8Array(512 * (secteurs + 1));
      b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      const dv = new DataView(b.buffer);
      dv.setUint16(0x1e, 9, true); dv.setUint16(0x20, 6, true);
      dv.setUint32(0x2c, nbFat, true); dv.setUint32(0x30, 0, true); dv.setUint32(0x38, 4096, true);
      dv.setUint32(0x44, 1, true); dv.setUint32(0x48, 0xffffffff, true);
      // Le secteur DIFAT 1 se désigne lui-même comme suivant.
      dv.setUint32(512 * 2 + 508, 1, true);
      return b;
    };
    const codes = [];
    for (const [secteurs, nbFat] of [[3, 0x7fffffff], [400, 400]]) {
      try { lireFluxCfb(fichier(secteurs, nbFat)); codes.push("lu"); } catch (e) { codes.push(e.code || e.message); }
    }
    console.log(JSON.stringify(codes));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 20000, encoding: "utf8", maxBuffer: 1 << 20 });
  assert.equal(r.signal, null, "la lecture se termine (pas de boucle sans fin)");
  assert.deepEqual(JSON.parse(r.stdout.trim()), ["format", "format"]);
});

test("secret : le mot de passe chiffré ne se relit qu'avec la même clé et le même compte", async () => {
  const { cleDepuis, chiffrerMotDePasse, dechiffrerMotDePasse, motDePasseValide } = await chargerSecret();
  const cle = await cleDepuis(crypto.randomBytes(32).toString("base64"));
  const autre = await cleDepuis(crypto.randomBytes(32).toString("base64"));
  const c = await chiffrerMotDePasse(cle, "compte-1", "Essai-42");
  assert.match(c, /^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
  assert.ok(!c.includes("Essai-42"));
  assert.equal(await dechiffrerMotDePasse(cle, "compte-1", c), "Essai-42");
  await assert.rejects(dechiffrerMotDePasse(cle, "compte-2", c));
  await assert.rejects(dechiffrerMotDePasse(autre, "compte-1", c));
  await assert.rejects(cleDepuis("trop-court"));
  assert.equal(motDePasseValide(""), false);
  assert.equal(motDePasseValide("a\nb"), false);
});
