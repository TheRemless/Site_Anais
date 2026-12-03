// Fabrique une archive ZIP sans bibliothèque et sans compression (méthode « stored ») : les PDF sont déjà des images compressées. Sert au
// classeur Excel (releves-tableur.mjs) et aux archives d'un PDF par partenaire ou par facture. Noms en UTF-8 (drapeau 0x0800). Fonctions pures.
const TABLE_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export const crc32 = (octets) => {
  let c = 0xffffffff;
  for (const o of octets) c = TABLE_CRC[(c ^ o) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

// Date et heure au format DOS (heure de l'appareil, par tranches de deux secondes). Sans date : le 1er janvier 1980.
function dateDos(d) {
  if (!d || d.getFullYear() < 1980) return [0, 0x21];
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

const bloc = (champs) => {
  const b = new Uint8Array(champs.reduce((s, [t]) => s + t, 0));
  const v = new DataView(b.buffer);
  let p = 0;
  for (const [t, x] of champs) {
    if (t === 2) v.setUint16(p, x, true);
    else v.setUint32(p, x, true);
    p += t;
  }
  return b;
};

// fichiers : [[nom, Uint8Array ou texte]]. Deux fois le même nom serait écrasé à l'ouverture : refusé.
export function construireZip(fichiers, { date = null } = {}) {
  const encodeur = new TextEncoder();
  const [heure, jour] = dateDos(date);
  const corps = [];
  const index = [];
  const vus = new Set();
  let position = 0;
  for (const [nom, contenu] of fichiers) {
    const cle = nom.normalize("NFC").toLowerCase();
    if (vus.has(cle)) throw new Error(`Nom en double dans l'archive : ${nom}`);
    vus.add(cle);
    const n = encodeur.encode(nom);
    const d = typeof contenu === "string" ? encodeur.encode(contenu) : contenu;
    const commun = [[2, 20], [2, 0x800], [2, 0], [2, heure], [2, jour], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    const locale = bloc([[4, 0x04034b50], ...commun]);
    index.push(bloc([[4, 0x02014b50], [2, 20], ...commun, [2, 0], [2, 0], [2, 0], [4, 0], [4, position]]), n);
    corps.push(locale, n, d);
    position += locale.length + n.length + d.length;
  }
  const tailleIndex = index.reduce((s, x) => s + x.length, 0);
  const fin = bloc([[4, 0x06054b50], [2, 0], [2, 0], [2, fichiers.length], [2, fichiers.length], [4, tailleIndex], [4, position], [2, 0]]);
  const tout = [...corps, ...index, fin];
  const sortie = new Uint8Array(tout.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of tout) (sortie.set(x, p), (p += x.length));
  return sortie;
}

// Deux noms qui se confondent (même dossier sur un Mac : sans égard à la casse) : le suivant prend « -2 », « -3 » avant l'extension.
export function nomsUniques(noms) {
  const vus = new Set();
  const cle = (s) => s.normalize("NFC").toLowerCase();
  return noms.map((nom) => {
    const point = nom.lastIndexOf(".");
    const [base, ext] = point > 0 ? [nom.slice(0, point), nom.slice(point)] : [nom, ""];
    let essai = nom;
    for (let i = 2; vus.has(cle(essai)); i++) essai = `${base}-${i}${ext}`;
    vus.add(cle(essai));
    return essai;
  });
}
