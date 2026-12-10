// Ce qui sort dans l'export d'une agence, et sous quelle forme. Partagé par l'écran (views/donnees-conservation.mjs, dans le navigateur) et par l'export en
// ligne de commande (docs/gestion/sauvegarde/organisation-lib.mjs) : une seule liste de ce qui n'est jamais remis. Logique pure, testée par
// tests/gestion-export-organisation.test.js.

// Jamais remis à l'agence : les comptes de connexion (mots de passe hachés), les clés des appareils et de la banque, le coût de l'IA, les événements bruts du
// fournisseur WhatsApp (les messages sont dans whatsapp_messages), les réservations du quota IA, et les deux tables d'effacement (registre, fichiers en attente), et ce que l'agence a payé à l'éditeur.
export const TABLES_JAMAIS_REMISES = [
  "auth.users", "auth.identities", "public.abonnements_push", "public.assistant_journal", "public.whatsapp_evenements", "public.quotas_reservations",
  "public.banque_comptes_secrets", "public.effacements", "public.fichiers_a_effacer", "public.encaissements_gardes",
  // Notes privées de l'éditeur (migrations 250 et 252).
  "public.abonnements_historique", "public.abonnements_encaissements",
];

// ---- CSV ouvert par un tableur (point-virgule, guillemets doublés, marque d'ordre des octets) ------------------------------------------------------------------
// Une cellule qui commence par = + - @ serait lue comme une formule : une apostrophe la neutralise (un numéro « +41… » compris).
const cellule = (v) => {
  if (v === null || v === undefined) return "";
  const t = typeof v === "object" ? JSON.stringify(v) : String(v);
  const sur = typeof v === "string" && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  return /[";\n\r]/.test(sur) ? `"${sur.replaceAll('"', '""')}"` : sur;
};
export function versCsv(lignes) {
  if (!lignes.length) return "";
  const colonnes = [...new Set(lignes.flatMap((l) => Object.keys(l)))];
  return "\ufeff" + [colonnes.map(cellule).join(";"), ...lignes.map((l) => colonnes.map((c) => cellule(l[c])).join(";"))].join("\r\n") + "\r\n";
}

// ---- ZIP sans compression ---------------------------------------------------------------------------------------------------------------------------------------
const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(octets) {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE_CRC[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// Un chemin d'archive ne remonte jamais et ne porte pas les caractères refusés par Windows.
export const cheminSur = (c) => String(c).split("/").map((m) => m.replace(/[<>:"\\|?*\u0000-\u001f]/g, "_").replace(/^\.+$/, "_").slice(0, 120)).filter(Boolean).join("/") || "fichier";
// entrees : [{ chemin, octets (Uint8Array ou texte) }] → les morceaux du fichier, pour un Blob.
export function morceauxZip(entrees, date = new Date()) {
  const enc = new TextEncoder();
  const jour = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const heure = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const morceaux = [], central = [], pris = new Set();
  let position = 0;
  for (const e of entrees) {
    const octets = typeof e.octets === "string" ? enc.encode(e.octets) : e.octets;
    let chemin = cheminSur(e.chemin);
    for (let n = 2; pris.has(chemin.toLowerCase()); n++) chemin = cheminSur(e.chemin).replace(/(\.[^./]*)?$/, (x) => `-${n}${x}`);
    pris.add(chemin.toLowerCase());
    const nom = enc.encode(chemin), crc = crc32(octets);
    const commun = (v, d) => { v.setUint16(d, 20, true); v.setUint16(d + 2, 0x0800, true); v.setUint16(d + 4, 0, true); v.setUint16(d + 6, heure, true); v.setUint16(d + 8, jour, true); v.setUint32(d + 10, crc, true); v.setUint32(d + 14, octets.length, true); v.setUint32(d + 18, octets.length, true); v.setUint16(d + 22, nom.length, true); };
    const tete = new DataView(new ArrayBuffer(30));
    tete.setUint32(0, 0x04034b50, true); commun(tete, 4);
    const fiche = new DataView(new ArrayBuffer(46));
    fiche.setUint32(0, 0x02014b50, true); fiche.setUint16(4, 20, true); commun(fiche, 6); fiche.setUint32(42, position, true);
    morceaux.push(new Uint8Array(tete.buffer), nom, octets);
    central.push(new Uint8Array(fiche.buffer), nom);
    position += 30 + nom.length + octets.length;
  }
  const taille = central.reduce((n, x) => n + x.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, entrees.length, true); fin.setUint16(10, entrees.length, true); fin.setUint32(12, taille, true); fin.setUint32(16, position, true);
  return [...morceaux, ...central, new Uint8Array(fin.buffer)];
}

// ---- Le contenu de l'archive -------------------------------------------------------------------------------------------------------------------------------------
// Les archives de plus de 200 Mo tuent un onglet de téléphone : les fichiers joints partent par lots.
export const LOT_OCTETS = 200 * 1024 * 1024;
// Le format zip sans extension s'arrête à 65 535 entrées.
export const LOT_FICHIERS = 5000;

// tables : { nom: lignes }. Chaque table remplie sort deux fois : CSV pour un tableur, JSON pour un autre logiciel (types et objets imbriqués gardés).
export function entreesTables(tables) {
  return Object.entries(tables).filter(([, l]) => l.length).sort(([a], [b]) => a.localeCompare(b)).flatMap(([nom, lignes]) => [
    { chemin: `tables/${nom}.csv`, octets: versCsv(lignes) },
    { chemin: `json/${nom}.json`, octets: JSON.stringify(lignes, null, 1) },
  ]);
}
export function nomArchive(nom, date, partie = 0) {
  const sain = String(nom).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "agence";
  return `gestion-${sain}-${date.toISOString().slice(0, 10)}${partie ? `-fichiers-${partie}` : ""}.zip`;
}
