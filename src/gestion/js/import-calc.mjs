// Import de tableurs (constat AU-02, migrations 188 et 189) : lecture du fichier, correspondance des colonnes, normalisation, contrôle avant
// l'envoi, modèle et compte rendu. Logique pure, testable avec node --test ; la base refait chaque contrôle (importer_clients, …).
// Lecture : CSV (UTF-8 avec ou sans BOM, UTF-16 avec BOM, Windows-1252 ; virgule, point-virgule, tabulation ; guillemets et retours à la
// ligne dans une cellule) et XLSX (zip lu à la main, décompression par DecompressionStream du navigateur : aucune bibliothèque, ce fichier).
import { N_ } from "./i18n.mjs";
import { actives, erreurValeur, champRempli } from "./champs-calc.mjs";
// Règle du numéro local par pays (lot L4, PR 375) : la même que les écrans, l'Italie garde son 0.
import { numeroLocal } from "./defauts-organisation.mjs";
import { libelleUnite } from "./partenaires-calc.mjs";
import { formatNombre } from "./calc.mjs";

// Plafonds : 5 Mo par fichier, 10 000 lignes par import, 500 lignes par envoi à la base, 60 colonnes lues, 20 Mo décompressés pour un XLSX.
export const PLAFONDS = { octets: 5 * 1024 * 1024, lignes: 10000, lot: 500, colonnes: 60, decompresse: 20 * 1024 * 1024 };
export const OBJETS_IMPORT = [
  ["clients", N_("Clients")],
  ["partenaires", N_("Partenaires")],
  ["tarifs", N_("Tarifs")],
];
// Droit d'écriture qui ouvre chaque objet (le même qu'en base, droit_import).
export const droitImport = (objet, action = "ecrire") => `${objet === "clients" ? "clients" : "partenaires"}.${action}`;

// Les champs de l'outil proposés à la correspondance, avec les en-têtes reconnus en français et en anglais (sans accents, minuscules).
export const CHAMPS_IMPORT = {
  clients: [
    { cle: "nom", libelle: N_("Nom"), obligatoire: true, entetes: ["nom", "nom de famille", "last name", "lastname", "surname", "family name", "name", "client", "nom complet", "full name"] },
    { cle: "prenom", libelle: N_("Prénom"), entetes: ["prenom", "first name", "firstname", "given name", "forename"] },
    { cle: "civilite", libelle: N_("Civilité"), entetes: ["civilite", "titre", "title", "salutation", "mr mrs"] },
    { cle: "telephone", libelle: N_("Téléphone"), entetes: ["telephone", "tel", "phone", "mobile", "portable", "whatsapp", "gsm", "cell", "phone number", "numero", "natel"] },
    { cle: "email", libelle: N_("E-mail"), entetes: ["email", "e mail", "mail", "courriel", "adresse email", "email address"] },
    { cle: "adresse", libelle: N_("Adresse ou hôtel"), entetes: ["adresse", "address", "hotel", "ville", "city", "adresse postale"] },
    { cle: "notes", libelle: N_("Notes"), entetes: ["notes", "note", "remarque", "remarques", "commentaire", "commentaires", "comment", "comments", "remarks"] },
  ],
  partenaires: [
    { cle: "nom", libelle: N_("Nom"), obligatoire: true, entetes: ["nom", "name", "partenaire", "partner", "prestataire", "supplier", "fournisseur", "societe", "company", "entreprise"] },
    { cle: "categorie", libelle: N_("Catégorie"), entetes: ["categorie", "category", "type", "activite"] },
    { cle: "role", libelle: N_("Rôle"), entetes: ["role", "fonction", "service"] },
    { cle: "personne", libelle: N_("Personne de contact"), entetes: ["contact", "personne", "personne de contact", "contact person", "interlocuteur"] },
    { cle: "telephones", libelle: N_("Téléphones"), entetes: ["telephone", "telephones", "tel", "phone", "phones", "mobile", "whatsapp", "portable"] },
    { cle: "emails", libelle: N_("E-mails"), entetes: ["email", "emails", "e mail", "mail", "courriel"] },
    { cle: "line", libelle: "LINE", entetes: ["line", "line id"] },
    { cle: "web", libelle: N_("Site web"), entetes: ["web", "site", "site web", "website", "url"] },
    { cle: "adresse", libelle: N_("Adresse"), entetes: ["adresse", "address"] },
    { cle: "notes", libelle: N_("Notes"), entetes: ["notes", "note", "remarque", "remarques", "commentaire", "comments", "remarks"] },
  ],
  tarifs: [
    { cle: "partenaire", libelle: N_("Partenaire"), obligatoire: true, entetes: ["partenaire", "partner", "prestataire", "supplier", "fournisseur", "operator", "operateur"] },
    { cle: "libelle", libelle: N_("Libellé"), obligatoire: true, entetes: ["libelle", "prestation", "service", "produit", "product", "tour", "excursion", "activite", "description", "intitule", "nom", "name"] },
    { cle: "libelle_en", libelle: N_("Libellé en anglais"), entetes: ["libelle en anglais", "libelle en", "english name", "name en", "english"] },
    { cle: "famille", libelle: N_("Famille"), entetes: ["famille", "family", "categorie", "category", "type"] },
    { cle: "groupe", libelle: N_("Groupe"), entetes: ["groupe", "group", "programme", "program"] },
    { cle: "prix_vente", libelle: N_("Prix de vente"), entetes: ["prix", "prix de vente", "prix adulte", "price", "selling price", "sale price", "adult price", "tarif", "rate"] },
    { cle: "prix_enfant", libelle: N_("Prix enfant"), entetes: ["prix enfant", "enfant", "child price", "child", "kid price"] },
    { cle: "unite", libelle: N_("Unité"), entetes: ["unite", "unit", "units", "par", "per", "basis", "price basis", "pricing", "base du prix", "unite de prix", "type de prix", "price type"] },
    { cle: "net", libelle: N_("Prix net"), entetes: ["net", "prix net", "net price", "cout", "cost", "achat", "net adulte", "net adult"] },
    { cle: "net_enfant", libelle: N_("Net enfant"), entetes: ["net enfant", "net child", "child net", "cout enfant"] },
  ],
};

export const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
export const normaliserEntete = (t) => sansAccents(t).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---- Lecture des octets ---------------------------------------------------------------------------------------------------------
// Windows-1252 décodé ici : Node sans ICU complet (Node 20 de la CI) lit « windows-1252 » comme du Latin-1 et rend \x80 au lieu de €.
// Latin-1 partout, sauf 0x80 à 0x9F (euro, guillemets, tirets, Œ, Š…), d'après la table de WHATWG.
const CP1252 = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
export function windows1252(o) {
  let t = "";
  for (let i = 0; i < o.length; i += 8192) t += String.fromCharCode(...Array.from(o.subarray(i, i + 8192), (b) => (b >= 0x80 && b <= 0x9f ? CP1252.charCodeAt(b - 0x80) : b)));
  return t;
}
// UTF-8 avec BOM, UTF-16 avec BOM (« Texte Unicode » d'Excel), UTF-8 sans BOM s'il se décode sans faute, sinon Windows-1252 (Excel sous Windows).
export function decoderOctets(octets) {
  const o = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  if (o[0] === 0xef && o[1] === 0xbb && o[2] === 0xbf) return { texte: new TextDecoder("utf-8").decode(o.subarray(3)), encodage: "UTF-8 (BOM)" };
  if (o[0] === 0xff && o[1] === 0xfe) return { texte: new TextDecoder("utf-16le").decode(o.subarray(2)), encodage: "UTF-16" };
  if (o[0] === 0xfe && o[1] === 0xff) return { texte: new TextDecoder("utf-16be").decode(o.subarray(2)), encodage: "UTF-16" };
  try {
    return { texte: new TextDecoder("utf-8", { fatal: true }).decode(o), encodage: "UTF-8" };
  } catch {
    return { texte: windows1252(o), encodage: "Windows-1252" };
  }
}

// Le séparateur le plus régulier sur les dix premières lignes, hors guillemets : virgule, point-virgule, tabulation ou barre.
export function detecterSeparateur(texte) {
  const lignes = [];
  let cur = "";
  let guillemets = false;
  for (let i = 0; i < texte.length && lignes.length < 10; i++) {
    const c = texte[i];
    if (c === '"') guillemets = !guillemets;
    if (!guillemets && (c === "\n" || c === "\r")) {
      if (cur.trim()) lignes.push(cur);
      cur = "";
      continue;
    }
    cur += guillemets ? (c === '"' ? c : "") : c;
  }
  if (cur.trim() && lignes.length < 10) lignes.push(cur);
  let meilleur = ",";
  let note = -1;
  for (const s of ["\t", ";", ",", "|"]) {
    const n = lignes.map((l) => l.split(s).length - 1);
    if (!n.length || n[0] === 0) continue;
    const reguliers = n.filter((x) => x === n[0]).length;
    const score = reguliers * 100 + n[0];
    if (score > note) (note = score), (meilleur = s);
  }
  return meilleur;
}

// CSV selon la RFC 4180 : guillemets doublés, séparateur et retours à la ligne dans une cellule entre guillemets. Rend un tableau de lignes.
export function lireCsv(texte, sep = detecterSeparateur(texte)) {
  const lignes = [];
  let ligne = [];
  let cellule = "";
  let i = 0;
  let guillemets = false;
  const n = texte.length;
  while (i < n) {
    const c = texte[i];
    if (guillemets) {
      if (c === '"') {
        if (texte[i + 1] === '"') (cellule += '"'), (i += 2);
        else (guillemets = false), i++;
      } else (cellule += c), i++;
      continue;
    }
    if (c === '"' && cellule === "") {
      guillemets = true;
      i++;
    } else if (c === sep) {
      ligne.push(cellule);
      cellule = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      ligne.push(cellule);
      lignes.push(ligne);
      ligne = [];
      cellule = "";
      i += c === "\r" && texte[i + 1] === "\n" ? 2 : 1;
    } else (cellule += c), i++;
  }
  if (cellule !== "" || ligne.length) {
    ligne.push(cellule);
    lignes.push(ligne);
  }
  // Chaque ligne garde son rang dans le tableur (`rang`, 1 pour l'en-tête) : une ligne vide sautée ne décale pas les numéros.
  return lignes.map((l, i) => Object.assign(l.map((x) => sansControles(x.replace(/\r\n?/g, "\n"))), { rang: i + 1 })).filter((l) => l.some((x) => x.trim() !== ""));
}

// ---- XLSX : zip et XML lus sans bibliothèque ------------------------------------------------------------------------------------
const lire16 = (o, p) => o[p] | (o[p + 1] << 8);
const lire32 = (o, p) => (o[p] | (o[p + 1] << 8) | (o[p + 2] << 16) | (o[p + 3] << 24)) >>> 0;

// Les entrées d'un zip : { nom: { methode, taille, decompressee, debut } } depuis le répertoire central (fin de fichier).
export function entreesZip(o) {
  let fin = -1;
  for (let p = o.length - 22; p >= Math.max(0, o.length - 65557); p--) if (lire32(o, p) === 0x06054b50) { fin = p; break; }
  if (fin < 0) throw new Error("zip");
  const nombre = lire16(o, fin + 10);
  if (nombre > 2000) throw new Error("zip");
  let p = lire32(o, fin + 16);
  const entrees = {};
  for (let k = 0; k < nombre; k++) {
    if (lire32(o, p) !== 0x02014b50) throw new Error("zip");
    const methode = lire16(o, p + 10);
    const taille = lire32(o, p + 20);
    const decompressee = lire32(o, p + 24);
    const lnom = lire16(o, p + 28);
    const lextra = lire16(o, p + 30);
    const lcomm = lire16(o, p + 32);
    const local = lire32(o, p + 42);
    const nom = new TextDecoder().decode(o.subarray(p + 46, p + 46 + lnom));
    const debut = local + 30 + lire16(o, local + 26) + lire16(o, local + 28);
    entrees[nom] = { methode, taille, decompressee, debut };
    p += 46 + lnom + lextra + lcomm;
  }
  return entrees;
}

async function extraire(o, e, budget) {
  if (!e) return null;
  if (e.decompressee > budget.reste) throw new Error("trop_gros");
  budget.reste -= e.decompressee;
  const brut = o.subarray(e.debut, e.debut + e.taille);
  if (e.methode === 0) return new TextDecoder().decode(brut);
  if (e.methode !== 8 || typeof DecompressionStream === "undefined") throw new Error("zip");
  // La taille annoncée vient du fichier lui-même : un fichier qui ment (100 octets annoncés, 400 Mo réels) ne doit jamais être décompressé en
  // entier. Le flux se lit par morceaux et s'arrête dès qu'il dépasse ce qu'il annonçait (relecture R388-07).
  const lecteur = new Blob([brut]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const morceaux = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.length;
    if (total > e.decompressee + 1024) {
      await lecteur.cancel().catch(() => {});
      throw new Error("trop_gros");
    }
    morceaux.push(value);
  }
  const sortie = new Uint8Array(total);
  let pos = 0;
  for (const m of morceaux) (sortie.set(m, pos), (pos += m.length));
  return new TextDecoder().decode(sortie);
}

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
// Caractères de contrôle (le nul compris) hors tabulation et retours à la ligne : retirés à la lecture. Postgres refuse un \u0000 dans du
// JSON et tout le lot de 500 lignes tombait (relecture R388-10).
const CONTROLES = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
export const sansControles = (t) => String(t).replace(CONTROLES, "");
const caractere = (n) => (Number.isFinite(n) && n > 0 && n <= 0x10ffff ? sansControles(String.fromCodePoint(n)) : "");
export const decoderXml = (t) => String(t).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (e[0] === "#" ? caractere(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITES[e.toLowerCase()]));
const textesDe = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => decoderXml(m[1])).join("");
const colonne = (ref) => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Formats de date d'Excel : les numéros intégrés 14 à 22 et 45 à 47, et un format propre qui contient j, m ou a hors crochets et guillemets.
export function stylesDates(stylesXml) {
  if (!stylesXml) return new Set();
  const propres = new Map([...stylesXml.matchAll(/<numFmt\s[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [Number(m[1]), decoderXml(m[2])]));
  const estDate = (id) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (propres.has(id) && /[dmy]/i.test(propres.get(id).replace(/\[[^\]]*\]|"[^"]*"/g, "")) && !/^[#0.,%\s]*$/.test(propres.get(id)));
  const xfs = (stylesXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "";
  const ids = [...xfs.matchAll(/<xf\s[^>]*?numFmtId="(\d+)"/g)].map((m) => Number(m[1]));
  return new Set(ids.map((id, i) => (estDate(id) ? i : -1)).filter((i) => i >= 0));
}
// Numéro de série d'Excel (jours depuis le 30.12.1899) → AAAA-MM-JJ.
export const dateExcel = (n) => new Date(Math.round((Number(n) - 25569) * 86400000)).toISOString().slice(0, 10);

// La première feuille d'un classeur XLSX → tableau de lignes (textes). Les dates (cellule au format date) reviennent en AAAA-MM-JJ.
export async function lireXlsx(octets) {
  const o = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  const z = entreesZip(o);
  const budget = { reste: PLAFONDS.decompresse };
  const classeur = (await extraire(o, z["xl/workbook.xml"], budget)) || "";
  const rels = (await extraire(o, z["xl/_rels/workbook.xml.rels"], budget)) || "";
  // La première feuille visible : une feuille masquée (brouillon, calculs) placée en premier n'est pas celle qu'on veut importer (R388-12).
  const feuilles = [...classeur.matchAll(/<sheet\s([^>]*)\/?>/g)].map((m) => ({ id: (m[1].match(/r:id="([^"]+)"/) || [])[1], nom: decoderXml((m[1].match(/\bname="([^"]*)"/) || [])[1] || ""), masquee: /\bstate="(hidden|veryHidden)"/.test(m[1]) }));
  const visible = feuilles.find((f) => !f.masquee) || feuilles[0] || {};
  const premiere = visible.id;
  const cible = premiere && (rels.match(new RegExp(`<Relationship\\s[^>]*Id="${premiere}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`<Relationship\\s[^>]*Target="([^"]+)"[^>]*Id="${premiere}"`)) || [])[1];
  const chemin = cible ? (cible.startsWith("/") ? cible.slice(1) : `xl/${cible}`) : "xl/worksheets/sheet1.xml";
  const feuille = await extraire(o, z[chemin] || z["xl/worksheets/sheet1.xml"], budget);
  if (!feuille) throw new Error("zip");
  const partages = await extraire(o, z["xl/sharedStrings.xml"], budget);
  const chaines = partages ? [...partages.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textesDe(m[1])) : [];
  const dates = stylesDates(await extraire(o, z["xl/styles.xml"], budget));
  const lignes = [];
  for (const r of feuille.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const ligne = [];
    ligne.rang = Number((r[1].match(/\br="(\d+)"/) || [])[1]) || lignes.length + 1;
    for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
      const t = (attrs.match(/\bt="(\w+)"/) || [])[1] || "n";
      const s = Number((attrs.match(/\bs="(\d+)"/) || [])[1] || -1);
      const corps = c[2] || "";
      const v = (corps.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let valeur = "";
      if (t === "s") valeur = chaines[Number(v)] ?? "";
      else if (t === "inlineStr") valeur = textesDe(corps);
      else if (t === "b") valeur = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
      else if (t === "e") valeur = "";
      else if (v !== undefined) valeur = t === "n" && dates.has(s) && Number.isFinite(Number(v)) ? dateExcel(v) : decoderXml(v);
      const i = ref ? colonne(ref) : ligne.length;
      if (i >= PLAFONDS.colonnes) continue;
      while (ligne.length < i) ligne.push("");
      ligne[i] = valeur;
    }
    lignes.push(ligne);
    if (lignes.length > PLAFONDS.lignes + 2) break;
  }
  return Object.assign(lignes.filter((l) => l.some((x) => String(x).trim() !== "")), { feuille: visible.nom || "" });
}

// Fichier → { lignes, format, encodage }. XLSX reconnu à sa signature zip, le reste lu comme du texte. Erreur : { erreur: code }.
export async function lireFichier(octets, nom = "") {
  const o = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  if (o.length > PLAFONDS.octets) return { erreur: "trop_gros" };
  if (!o.length) return { erreur: "vide" };
  try {
    if (o[0] === 0x50 && o[1] === 0x4b) {
      const lignes = await lireXlsx(o);
      return { lignes, format: "XLSX", encodage: "", feuille: lignes.feuille };
    }
    if (/\.(xls|numbers|ods)$/i.test(nom) || (o[0] === 0xd0 && o[1] === 0xcf)) return { erreur: "format" };
    const { texte, encodage } = decoderOctets(o);
    if (/\u0000/.test(texte.slice(0, 2000))) return { erreur: "format" };
    const sep = detecterSeparateur(texte);
    return { lignes: lireCsv(texte, sep), format: "CSV", encodage, separateur: sep };
  } catch (e) {
    return { erreur: e && e.message === "trop_gros" ? "trop_gros" : "illisible" };
  }
}

// ---- Correspondance des colonnes --------------------------------------------------------------------------------------------------
// Les cibles possibles d'un objet : ses champs, puis les champs propres actifs (clients seulement : la fiche client a ses champs).
export function ciblesImport(objet, defs = []) {
  const base = CHAMPS_IMPORT[objet].map((c) => ({ ...c, propre: false }));
  const propres = objet === "clients" ? actives(defs, "client").map((d) => ({ cle: `champ:${d.cle}`, libelle: d.libelle, obligatoire: !!d.obligatoire, entetes: [normaliserEntete(d.libelle), normaliserEntete(d.cle)], propre: true, def: d })) : [];
  return [...base, ...propres];
}

// Une cible par colonne (ou « » pour ignorer) : la correspondance retenue d'abord (même en-tête exact), puis l'en-tête reconnu.
// Chaque cible ne sert qu'une fois. `retenue` : { en-tête: cible } de l'organisation.
export function devinerCorrespondance(entetes, objet, { retenue = {}, defs = [] } = {}) {
  const cibles = ciblesImport(objet, defs);
  const valides = new Set(cibles.map((c) => c.cle));
  const prises = new Set();
  const sortie = entetes.map(() => "");
  entetes.forEach((e, i) => {
    const r = retenue[String(e).trim()];
    if (r !== undefined && (r === "" || (valides.has(r) && !prises.has(r)))) {
      sortie[i] = r;
      if (r) prises.add(r);
    }
  });
  // « Prix par groupe », « Price per boat » : un prix, pas la colonne Groupe ni l'unité (R445-04). « Prix enfant » et « Prix net » gardent leur champ.
  if (objet === "tarifs") entetes.forEach((e, i) => {
    const n = normaliserEntete(e);
    if (sortie[i] || prises.has("prix_vente") || retenue[String(e).trim()] === "") return;
    if (/^(prix|price|tarif|rate)\b.*\b(par|per|groupe|group|bateau|boat|personne|person|pax|prive|private)\b/.test(n) && !/\b(enfant|child|children|kid|net|cout|cost)\b/.test(n)) (sortie[i] = "prix_vente"), prises.add("prix_vente");
  });
  entetes.forEach((e, i) => {
    if (sortie[i] || retenue[String(e).trim()] === "") return;
    const n = normaliserEntete(e);
    if (!n) return;
    const c = cibles.find((x) => !prises.has(x.cle) && x.entetes.includes(n)) || cibles.find((x) => !prises.has(x.cle) && x.entetes.some((h) => h.length > 3 && (n.startsWith(`${h} `) || n.endsWith(` ${h}`))));
    if (c) {
      sortie[i] = c.cle;
      prises.add(c.cle);
    }
  });
  return sortie;
}

// La correspondance à retenir : { en-tête: cible } pour chaque colonne nommée.
export const correspondanceARetenir = (entetes, choix) => Object.fromEntries(entetes.map((e, i) => [String(e).trim().slice(0, 200), choix[i] || ""]).filter(([e]) => e));

// Les obligatoires sans colonne : rend la liste des cibles manquantes.
export const obligatoiresManquants = (objet, choix, defs = []) => ciblesImport(objet, defs).filter((c) => c.obligatoire && !choix.includes(c.cle));

// ---- Normalisation des cellules ------------------------------------------------------------------------------------------------
// Téléphone : « + » et les chiffres. « 00 » devient « + ». Un numéro local (« 079… ») prend l'indicatif choisi pour le fichier ; sans
// indicatif choisi, il reste tel quel et la ligne est en erreur (rien n'est deviné). Rend { valeur, erreur }.
export function normaliserTelephone(brut, indicatif = "") {
  let t = String(brut ?? "").replace(/[\s.\-()  ‐-―/]/g, "");
  if (!t) return { valeur: "" };
  if (/^'/.test(t)) t = t.slice(1);
  if (/^00[1-9]/.test(t)) t = `+${t.slice(2)}`;
  const ind = String(indicatif || "").replace(/\D/g, "");
  // « 41791234567 » : l'indicatif est déjà écrit, sans le « + » ; il n'est pas ajouté une seconde fois.
  if (!t.startsWith("+") && ind) t = !t.startsWith("0") && t.startsWith(ind) && t.length >= ind.length + 8 ? `+${t}` : numeroLocal(t, { indicatif: `+${ind}` }) || t;
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(String(brut).trim())) return { valeur: t, erreur: "telephone_scientifique" };
  return { valeur: t, erreur: erreurTelephone(t) };
}
// Mêmes règles que la fonction erreur_telephone_import de la base.
export function erreurTelephone(t) {
  if (!t) return null;
  if (!/^\+[1-9]\d{7,14}$/.test(t)) return "telephone_sans_indicatif";
  if (/^\+(1|33|41)/.test(t) && t.length !== 12) return "telephone_longueur";
  return null;
}
// Plusieurs numéros dans une cellule (« +41 79 … / +41 78 … ») : séparés par « / », « ; », « , » ou un retour à la ligne.
export const plusieurs = (brut) => String(brut ?? "").split(/[\/;,\n]+/).map((x) => x.trim()).filter(Boolean);

export const normaliserEmail = (brut) => String(brut ?? "").trim().replace(/^mailto:/i, "").toLowerCase();
export const erreurEmail = (t) => (!t ? null : t.length > 254 || !/^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]{2,}$/.test(t) ? "email" : null);

// Nombre : « 1 200,50 », « 1,200.50 », « 1.200,50 », « 1'200 », « 12,5 », « ฿1,500 », « CHF 80.– ». Une virgule seule suivie de trois chiffres
// est un séparateur de milliers (« 1,200 » = 1200), suivie d'un ou deux chiffres une décimale. Rend un nombre ou null (illisible), « » donne undefined.
export function lireNombre(brut) {
  let t = String(brut ?? "").trim();
  if (!t) return undefined;
  t = t.replace(/[\s  '’]/g, "").replace(/^[^\d\-+.,]+/, "").replace(/[^\d.,]+$/, "").replace(/\.–$|\.-$/, "");
  if (!/^[-+]?[\d.,]+$/.test(t)) return null;
  const virg = (t.match(/,/g) || []).length;
  const pts = (t.match(/\./g) || []).length;
  if (virg && pts) {
    const dec = t.lastIndexOf(",") > t.lastIndexOf(".") ? "," : ".";
    const mil = dec === "," ? "." : ",";
    t = t.split(mil).join("").replace(dec, ".");
  } else if (virg === 1) t = /,\d{3}$/.test(t) && !/^[-+]?0,/.test(t) ? t.replace(",", "") : t.replace(",", ".");
  else if (virg > 1) t = t.split(",").join("");
  else if (pts > 1) t = t.split(".").join("");
  else if (pts === 1 && /^[-+]?\d{1,3}\.\d{3}$/.test(t) && !/^[-+]?0\./.test(t)) t = t.replace(".", "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const MOIS = { janvier: 1, janv: 1, jan: 1, january: 1, fevrier: 2, fevr: 2, fev: 2, february: 2, feb: 2, mars: 3, march: 3, mar: 3, avril: 4, avr: 4, april: 4, apr: 4, mai: 5, may: 5, juin: 6, june: 6, jun: 6, juillet: 7, juil: 7, july: 7, jul: 7, aout: 8, august: 8, aug: 8, septembre: 9, sept: 9, sep: 9, september: 9, octobre: 10, oct: 10, october: 10, novembre: 11, nov: 11, november: 11, decembre: 12, dec: 12, december: 12 };
const iso = (a, m, j) => {
  const an = a < 100 ? 2000 + a : a;
  const d = new Date(Date.UTC(an, m - 1, j));
  return d.getUTCFullYear() === an && d.getUTCMonth() === m - 1 && d.getUTCDate() === j ? `${an}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}` : null;
};
// Dates : AAAA-MM-JJ, JJ/MM/AAAA, JJ.MM.AAAA, JJ-MM-AAAA (ou MM/JJ selon `ordre`), « 3 mars 2026 », « March 3, 2026 », numéro de série
// d'Excel. Rend AAAA-MM-JJ ou null.
export function lireDate(brut, ordre = "jma") {
  const t = sansAccents(String(brut ?? "").trim()).toLowerCase();
  if (!t) return undefined;
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ t].*)?$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/);
  if (m) return ordre === "mja" ? iso(+m[3], +m[1], +m[2]) : iso(+m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2})(?:er)?\s+([a-z]+)\.?\s+(\d{4})$/);
  if (m && MOIS[m[2]]) return iso(+m[3], MOIS[m[2]], +m[1]);
  m = t.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m && MOIS[m[1]]) return iso(+m[3], MOIS[m[1]], +m[2]);
  if (/^\d{5}(\.\d+)?$/.test(t) && +t > 20000 && +t < 80000) return dateExcel(+t);
  return null;
}
// L'ordre des dates d'une colonne : « mja » si une date a son deuxième nombre au-delà de 12 (05/23/2026), « jma » sinon (par défaut, et si ambigu).
export function ordreDates(valeurs) {
  let jma = false;
  let mja = false;
  for (const v of valeurs) {
    const m = String(v ?? "").trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (!m) continue;
    if (+m[1] > 12) jma = true;
    if (+m[2] > 12) mja = true;
  }
  return mja && !jma ? "mja" : "jma";
}

export function lireOuiNon(brut) {
  const t = sansAccents(String(brut ?? "").trim()).toLowerCase();
  if (!t) return undefined;
  if (["oui", "o", "yes", "y", "vrai", "true", "1", "x", "ja", "si"].includes(t)) return true;
  if (["non", "n", "no", "faux", "false", "0", "nein"].includes(t)) return false;
  return null;
}

// Famille d'un tarif : le code, ou son nom en français ou en anglais. « » donne « autre ». Rend le code ou null.
// Chaque nom, au singulier et au pluriel (un « s » de plus), en français et en anglais.
const FAMILLES_NOMS = Object.fromEntries(
  [["excursion", ["excursion", "tour"]], ["activite", ["activite", "activity", "activitie"]], ["location", ["location", "rental"]], ["transfert", ["transfert", "transfer"]], ["frais", ["frais", "frais de parc", "fee", "park fee"]], ["autre", ["autre", "other"]]].flatMap(([code, noms]) => noms.flatMap((n) => [[n, code], [`${n}s`, code]]))
);
export const lireFamille = (brut) => {
  const t = normaliserEntete(brut);
  return t ? FAMILLES_NOMS[t] || null : "autre";
};
const UNITES_NOMS = { pp: "pp", "par personne": "pp", "per person": "pp", personne: "pp", person: "pp", pax: "pp", "p p": "pp", "per pax": "pp", "par pax": "pp", "par tete": "pp", "per head": "pp", pers: "pp", "par pers": "pp", "per pers": "pp", persons: "pp", personnes: "pp", ad: "ad", "par adulte": "ad", "per adult": "ad", adulte: "ad", adult: "ad", ch: "ch", "par enfant": "ch", "per child": "ch", boat: "boat", bateau: "boat", "par bateau": "boat", "per boat": "boat", veh: "veh", vehicule: "veh", vehicle: "veh", "par vehicule": "veh", "per vehicle": "veh", car: "veh", day: "day", jour: "day", "par jour": "day", "per day": "day", ses: "ses", session: "ses", "par session": "ses", "per session": "ses", grp: "grp", groupe: "grp", group: "grp", "par groupe": "grp", "per group": "grp", sup: "sup", "par personne supplementaire": "sup", "per extra person": "sup" };
export const lireUnite = (brut) => {
  const t = normaliserEntete(brut);
  return t ? UNITES_NOMS[t] ?? null : "";
};
// Tarif sans unité dans le fichier (V-12) : un prix sans unité se compte une seule fois, donc un « prix adulte » facturait un adulte pour
// deux. L'unité absente se lit dans l'en-tête du prix ou dans le nom du tarif, sinon elle se
// demande dans l'aperçu.
// Le prix est-il celui d'un groupe ? Lu dans l'en-tête de la colonne du prix (« Price per boat », « Prix par groupe », « Adult price ») : il
// vaut pour les lignes sans unité. Un en-tête qui ne dit rien (« Price ») ne décide de rien (R445-04).
export const uniteDeLEntete = (entete) => {
  const n = normaliserEntete(entete);
  // « Prix pour 2 personnes » n'est pas un prix par personne. « Day tour price », « Boat trip price » nomment la sortie : il faut « par » (R445-11).
  if (/\d/.test(n)) return "";
  // « Price per boat (all persons) », « Price/boat (all pax) », « Price per group of persons » disent les deux : on demande plutôt que de multiplier
  // par les personnes.
  if (/\b(adultes?|adults?|personnes?|persons?|pers|pax|pp|participants?|head)\b/.test(n) && /\b(bateau|boat|vehicule|vehicle|car|van|minivan|voiture|cab|groupe|group)\b/.test(n)) return "";
  for (const [motif, u] of [
    [/\b(adultes?|adults?|personnes?|persons?|pers|pax|pp|participants?|head)\b/, "pp"],
    [/\b(par|per) (bateau|boat)\b/, "boat"],
    [/\b(par|per) (vehicule|vehicle|car|van|minivan|voiture|cab)\b/, "veh"],
    [/\b(par|per) (groupe|group)\b|^(groupe?|total|private) (price|rate)$|^(prix|tarif) (groupe|total|prive)$/, "grp"],
    [/\b(par|per) (jour|day)\b/, "day"],
    [/\b(par|per) session\b/, "ses"],
  ]) if (motif.test(n)) return u;
  return "";
};
// Un tarif dont le nom annonce un prix de groupe : une capacité (« 1 to 8 people », « jusqu'à 8 pers », « Van up to 6 ») ou une prestation privée. Il a
// sa propre question dans l'aperçu, par groupe d'office : multiplié par les personnes, un bateau à 3 500 en coûterait 7 000 à deux.
// Une durée (« 1 to 2 hours », « 1 à 3 jours ») ou une distance n'est pas une capacité : le nombre est suivi de personnes, ou, chez un bateau ou un
// véhicule, de tout sauf d'une durée, d'une distance, d'un nombre d'îles ou d'un âge (« Longtail up to 6 - Hong Islands » reste un prix de groupe). Dans
// le doute chez un engin, c'est un groupe : la question reste à l'écran, alors que « par personne » multiplierait sans rien dire.
const PRIVE = /\b(?:private|privee?s?|privatif|privative|charter|exclusive|whole boat|bateau entier)\b/;
const ETENDUE = "(?:\\b1 ?(?:to|a|-|–) ?\\d{1,2}|\\b(?:up to|jusqu ?a) \\d{1,2})";
const CAPACITE = new RegExp(`${ETENDUE} ?(?:people|ppl|persons?|personnes?|pers|pax|guests?|passengers?|passagers?|participants?|adults?|adultes?|voyageurs?|travell?ers?)\\b`);
// Après le nombre : une durée, une distance, des choses comptées au pluriel ou un âge. Le tiret ne compte que collé au mot (« 2-hour ») : « up to 10 -
// Day trip » annonce toujours un groupe, comme « up to 6 Island hopping ».
const PAS_DES_PERSONNES = "h|hr|hrs|hours?|heures?|min|mins|minutes?|days|jours|nights|nuits|weeks|semaines|months|mois|km|kms|m|meters?|metres?|miles?|islands|iles|isles|bays|beaches|plages|stops|spots|sites|dives|plongees|years|yrs|ans";
const ETENDUE_SEULE = new RegExp(`${ETENDUE}(?![0-9:%]|[.,]\\d|[ -]?(?:${PAS_DES_PERSONNES})\\b)`);
const ENGIN = /\b(?:boat|speedboat|longtail|catamaran|yacht|bateau|voilier|van|minivan|minibus|car|jeep|voiture|vehicle|vehicule)\b/;
export const annonceUnGroupe = (v) => {
  const t = sansAccents([v.libelle, v.libelle_en, v.groupe].filter(Boolean).join(" ; ")).toLowerCase().replace(/['’]/g, " ");
  return PRIVE.test(t) || CAPACITE.test(t) || (ENGIN.test(t) && ETENDUE_SEULE.test(t));
};
// Une location, un transfert ou un frais comptent une fois d'habitude (R445-12) : ils ne suivent pas la réponse donnée pour les excursions. Leur question
// propose « compté une fois », qui laisse le tarif sans unité, comme ceux qu'on saisit à la main.
const FAMILLES_UNE_FOIS = ["location", "transfert", "frais"];
export const UNE_FOIS = "une_fois";
export const UNITES_IMPORT = ["pp", "ad", "grp", "boat", "veh", "day", "ses"];
export const uniteProposee = (choisie = "", sinon = "pp") => (UNITES_IMPORT.includes(choisie) ? choisie : sinon);

// ---- Lignes à envoyer -----------------------------------------------------------------------------------------------------------
const TEXTES = { clients: ["nom", "prenom", "civilite", "adresse", "notes"], partenaires: ["nom", "categorie", "role", "personne", "line", "web", "adresse", "notes"], tarifs: ["partenaire", "libelle", "libelle_en", "groupe"] };
const LONGUEURS = { nom: 150, prenom: 100, civilite: 30, adresse: 500, notes: 5000, categorie: 60, role: 120, personne: 120, line: 80, web: 300, partenaire: 200, libelle: 200, libelle_en: 200, groupe: 80 };

// Prépare chaque ligne du fichier (sans l'en-tête) : { n, valeurs (ce qui part en base), erreurs (codes), resume (pour l'aperçu) }.
// `n` est le numéro de la ligne dans le tableur (l'en-tête est la ligne 1). Les erreurs viennent des mêmes règles que la base ;
// la base refait tout à l'envoi et c'est son classement qui compte.
export function preparerLignes(lignes, choix, objet, { indicatif = "", defs = [], ordres = {}, decalage = 0, uniteDefaut = "", uniteGroupe = "", uniteAutres = "" } = {}) {
  const cibles = ciblesImport(objet, defs);
  const colonnes = Object.fromEntries(choix.map((c, i) => [c, i]).filter(([c]) => c));
  // Une apostrophe posée devant « = + - @ » par un export neutralisé (le modèle, un compte rendu) est retirée à la lecture.
  const cell = (l, cle) => (colonnes[cle] === undefined ? "" : sansControles(String(l[colonnes[cle]] ?? "")).trim().replace(/^'(?=[=+\-@\uff1d\uff0b\uff0d\uff20])/, ""));
  if (objet === "partenaires" && colonnes.nom === undefined) return [];
  return lignes.map((l, k) => {
    const n = l.rang || k + 2 + decalage;
    const v = { n };
    const erreurs = [];
    let uniteSupposee = false;
    let uniteADemander = false;
    for (const t of TEXTES[objet]) {
      const x = cell(l, t);
      if (x) v[t] = x;
      if (x.length > (LONGUEURS[t] || 500)) erreurs.push(["trop_long", { champ: t }]);
    }
    if (objet === "clients") {
      if (!v.nom) erreurs.push(["nom_manquant"]);
      const tel = normaliserTelephone(cell(l, "telephone"), indicatif);
      if (tel.valeur) v.telephone = tel.valeur;
      if (tel.erreur) erreurs.push([tel.erreur, { valeur: cell(l, "telephone") }]);
      const mel = normaliserEmail(cell(l, "email"));
      if (mel) v.email = mel;
      if (erreurEmail(mel)) erreurs.push(["email", { valeur: mel }]);
      const champs = {};
      for (const c of cibles.filter((x) => x.propre)) {
        const brut = cell(l, c.cle);
        const d = c.def;
        let val;
        if (brut === "") val = undefined;
        else if (d.type === "nombre") val = lireNombre(brut);
        else if (d.type === "date") val = lireDate(brut, ordres[c.cle] || "jma");
        else if (d.type === "oui_non") val = lireOuiNon(brut);
        else if (d.type === "liste") val = (d.choix || []).find((x) => normaliserEntete(x) === normaliserEntete(brut)) ?? brut;
        else val = brut;
        if (val === null) erreurs.push(["champ_illisible", { champ: d.libelle }]);
        else if (val !== undefined) {
          const e = erreurValeur(d, val);
          if (e) erreurs.push(["champ_valeur", { champ: d.libelle, raison: e }]);
          else champs[d.cle] = val;
        }
        if (d.obligatoire && !champRempli(champs[d.cle]) && !erreurs.some((x) => x[1] && x[1].champ === d.libelle)) erreurs.push(["champ_obligatoire", { champ: d.libelle }]);
      }
      if (Object.keys(champs).length) v.champs = champs;
    } else if (objet === "partenaires") {
      if (!v.nom) erreurs.push(["nom_manquant"]);
      const tels = plusieurs(cell(l, "telephones")).map((x) => normaliserTelephone(x, indicatif));
      if (tels.length) v.telephones = tels.map((x) => x.valeur);
      for (const t of tels) if (t.erreur) erreurs.push([t.erreur, { valeur: t.valeur }]);
      const mels = plusieurs(cell(l, "emails")).map(normaliserEmail);
      if (mels.length) v.emails = mels;
      for (const m of mels) if (erreurEmail(m)) erreurs.push(["email", { valeur: m }]);
      if (tels.length > 5 || mels.length > 5) erreurs.push(["trop_de_contacts"]);
    } else {
      if (!v.partenaire) erreurs.push(["partenaire_manquant"]);
      if (!v.libelle) erreurs.push(["libelle_manquant"]);
      const fam = lireFamille(cell(l, "famille"));
      if (fam === null) erreurs.push(["famille", { valeur: cell(l, "famille") }]);
      else v.famille = fam;
      const uni = lireUnite(cell(l, "unite"));
      if (uni === null) erreurs.push(["unite", { valeur: cell(l, "unite") }]);
      else {
        uniteSupposee = uni === "" && (annonceUnGroupe(v) ? "groupe" : FAMILLES_UNE_FOIS.includes(v.famille) ? UNE_FOIS : "personne");
        v.unite = uni || (uniteSupposee === "groupe" ? uniteProposee(uniteGroupe, "grp") : uniteSupposee === UNE_FOIS ? uniteProposee(uniteAutres, "") : uniteProposee(uniteDefaut));
      }
      // « personne » : la réponse vient de la question générale. Ni l'en-tête, ni le nom, ni la personne n'ont tranché : l'unité reste à demander, l'écran
      // n'importe pas sans réponse (R445-04). « Par personne » n'est là que pour ne jamais partir vide si un autre appelant l'oubliait.
      uniteADemander = (uniteSupposee === "personne" && !UNITES_IMPORT.includes(uniteDefaut)) || (uniteSupposee === UNE_FOIS && ![...UNITES_IMPORT, UNE_FOIS].includes(uniteAutres));
      for (const k2 of ["prix_vente", "prix_enfant", "net", "net_enfant"]) {
        const x = lireNombre(cell(l, k2));
        if (x === null || (typeof x === "number" && (x < 0 || x >= 1e9))) erreurs.push(["montant", { champ: k2, valeur: cell(l, k2) }]);
        else if (x !== undefined) v[k2] = Math.round(x * 100) / 100;
      }
    }
    return { n, valeurs: v, erreurs, resume: resumeLigne(objet, uniteADemander ? { ...v, unite: "" } : v), ...(uniteSupposee ? { uniteSupposee } : {}), ...(uniteADemander ? { uniteADemander } : {}) };
  });
}

export const resumeLigne = (objet, v) =>
  objet === "clients" ? [[v.prenom, v.nom].filter(Boolean).join(" "), v.telephone || v.email || ""].filter(Boolean).join(" · ") : objet === "partenaires" ? [v.nom, (v.telephones || [])[0] || (v.emails || [])[0] || v.categorie || ""].filter(Boolean).join(" · ") : [v.libelle, v.partenaire, v.prix_vente !== undefined ? [formatNombre(v.prix_vente), libelleUnite(v.unite || "")].filter((x) => x !== "").join(" ") : ""].filter(Boolean).join(" · ");

// Doublons dans le fichier lui-même (même téléphone, même e-mail, même nom de partenaire, même tarif chez le même partenaire) : la
// deuxième ligne est marquée, avec le numéro de la première. La base les retrouve aussi à l'envoi.
export function doublonsDansLeFichier(prepares, objet) {
  const vus = new Map();
  const cles = (v) =>
    objet === "clients" ? [v.telephone && `t${v.telephone.replace(/\D/g, "")}`, v.email && `m${v.email}`, !v.telephone && !v.email && v.nom && `n${normaliserEntete(`${v.prenom || ""}${v.nom}`).replace(/ /g, "")}`].filter(Boolean) : objet === "partenaires" ? [v.nom && normaliserEntete(v.nom).replace(/ /g, "")].filter(Boolean) : [v.partenaire && v.libelle && `${normaliserEntete(v.partenaire)}|${normaliserEntete(v.libelle)}`].filter(Boolean);
  const sortie = new Map();
  for (const p of prepares) {
    if (p.erreurs.length) continue;
    const c = cles(p.valeurs);
    const premier = c.map((x) => vus.get(x)).find(Boolean);
    if (premier) sortie.set(p.n, premier);
    else for (const x of c) vus.set(x, p.n);
  }
  return sortie;
}

// ---- Raisons lisibles -----------------------------------------------------------------------------------------------------------
// Les raisons de la base (en français) et du navigateur (codes) → { cle à traduire, variables }. Une raison inconnue reste telle quelle.
export const RAISONS = {
  nom_manquant: N_("Nom manquant."),
  partenaire_manquant: N_("Partenaire manquant."),
  libelle_manquant: N_("Libellé manquant."),
  trop_long: N_("Une cellule est trop longue."),
  telephone_sans_indicatif: N_("Téléphone sans indicatif international : choisissez l'indicatif du pays pour les numéros locaux."),
  telephone_longueur: N_("Téléphone au mauvais nombre de chiffres pour son pays."),
  telephone_scientifique: N_("Téléphone abîmé par le tableur (écrit en 6,6E+10) : mettez la colonne au format texte et exportez de nouveau."),
  email: N_("E-mail illisible."),
  champ_illisible: N_("{champ} : valeur illisible."),
  champ_valeur: N_("{champ} : {raison}."),
  champ_obligatoire: N_("Champ obligatoire vide : {champ}."),
  trop_de_contacts: N_("Cinq téléphones et cinq e-mails au plus."),
  famille: N_("Famille inconnue : excursion, activité, location, transfert, frais ou autre."),
  unite: N_("Unité inconnue : par personne, par adulte, par enfant, par bateau, par véhicule, par jour, par session ou par groupe."),
  montant: N_("Montant illisible : {valeur}."),
  doublon_fichier: N_("Même client, partenaire ou tarif que la ligne {n} du fichier."),
};
const MOTIFS_BASE = [
  [/^nom manquant$/, N_("Nom manquant.")],
  [/^partenaire manquant$/, N_("Partenaire manquant.")],
  [/^libellé manquant$/, N_("Libellé manquant.")],
  [/^(nom ou prénom trop long|adresse ou notes trop longues|une cellule est trop longue)$/, N_("Une cellule est trop longue.")],
  [/^téléphone sans indicatif/, N_("Téléphone sans indicatif international : choisissez l'indicatif du pays pour les numéros locaux.")],
  [/^téléphone au mauvais nombre/, N_("Téléphone au mauvais nombre de chiffres pour son pays.")],
  [/^e-mail illisible$/, N_("E-mail illisible.")],
  [/^même téléphone que « (?<nom>.*) »$/, N_("Même téléphone que « {nom} ».")],
  [/^même e-mail que « (?<nom>.*) »$/, N_("Même e-mail que « {nom} ».")],
  [/^même nom que « (?<nom>.*) », sans/, N_("Même nom que « {nom} », sans téléphone ni e-mail pour les distinguer.")],
  [/^même ligne que la ligne (?<n>\d+)$/, N_("Même ligne que la ligne {n}.")],
  [/^ligne déjà importée le (?<date>.*)$/, N_("Ligne déjà importée le {date}.")],
  [/^partenaire déjà présent : « (?<nom>.*) »$/, N_("Partenaire déjà présent : « {nom} ».")],
  [/^tarif déjà présent chez ce partenaire : « (?<nom>.*) »$/, N_("Tarif déjà présent chez ce partenaire : « {nom} ».")],
  [/^partenaire « (?<nom>.*) » introuvable/, N_("Partenaire « {nom} » introuvable : importez-le d'abord.")],
  [/^deux partenaires s'appellent « (?<nom>.*) »/, N_("Deux partenaires s'appellent « {nom} » : renommez l'un d'eux.")],
  [/^famille inconnue$/, N_("Famille inconnue : excursion, activité, location, transfert, frais ou autre.")],
  [/^unité inconnue$/, N_("Unité inconnue : par personne, par adulte, par enfant, par bateau, par véhicule, par jour, par session ou par groupe.")],
  [/^(montant illisible|montant hors limites|montant à plus de deux décimales)$/, N_("Montant illisible, négatif ou à plus de deux décimales.")],
  [/^votre rôle ne permet pas de fixer un prix de vente$/, N_("Votre rôle ne permet pas de fixer un prix de vente : laissez la colonne vide ou demandez à l'administratrice.")],
  [/^votre rôle ne permet pas d'écrire les prix nets$/, N_("Votre rôle ne permet pas d'écrire les prix nets.")],
  [/^cinq téléphones/, N_("Cinq téléphones et cinq e-mails au plus.")],
  [/^champ obligatoire vide : (?<champ>.*)$/, N_("Champ obligatoire vide : {champ}.")],
  [/^champ propre inconnu « (?<champ>.*) »$/, N_("Champ propre inconnu : {champ}.")],
  [/^(?<champ>[^:]+) : (?<raison>texte attendu|texte de plus de 500 caractères|nombre attendu|nombre trop grand|date attendue \(AAAA-MM-JJ\)|date impossible|oui ou non attendu|valeur absente de la liste)$/, N_("{champ} : {raison}.")],
  [/^refusée par la base : (?<message>.*)$/, N_("Refusée par la base : {message}")],
  [/^illisible dans le fichier : (?<code>\w+)/, N_("Illisible dans le fichier.")],
  [/^fiche déjà supprimée$/, N_("Fiche déjà supprimée.")],
  [/^tarif déjà supprimé$/, N_("Tarif déjà supprimé.")],
  [/^fiche modifiée depuis l'import$/, N_("Fiche modifiée depuis l'import.")],
  [/^tarif modifié depuis l'import$/, N_("Tarif modifié depuis l'import.")],
  [/^prix nets modifiés depuis l'import$/, N_("Prix nets modifiés depuis l'import.")],
  [/^fiche utilisée par un dossier$/, N_("Fiche utilisée par un dossier.")],
  [/^tarif utilisé par une réservation$/, N_("Tarif utilisé par une réservation.")],
  [/^partenaire qui a des tarifs/, N_("Partenaire qui a des tarifs, des trajets ou des réservations.")],
  [/^fiche utilisée ailleurs$/, N_("Fiche utilisée ailleurs.")],
  [/^cellule illisible \(texte attendu\)$/, N_("Cellule illisible : du texte est attendu.")],
  [/^dossier dans la corbeille/, N_("Un dossier de ce client est dans la corbeille : restaurez-le ou videz-le d'abord.")],
  [/^fiche reliée à une conversation WhatsApp$/, N_("Fiche reliée à une conversation WhatsApp.")],
  [/^fiche reliée à une tâche$/, N_("Fiche reliée à une tâche.")],
  [/^partenaire qui a ses coordonnées de paiement$/, N_("Partenaire qui a ses coordonnées de paiement.")],
  [/^partenaire qui a un accès à son espace$/, N_("Partenaire qui a un accès à son espace.")],
  [/^fiche utilisée par une réservation$/, N_("Fiche utilisée par une réservation.")],
  [/^fiche reliée ailleurs \((?<table>[a-z_]+)\)$/, N_("Fiche reliée ailleurs ({table}).")],
  [/^fiche qui a des souvenirs de l'assistant$/, N_("Fiche qui a des souvenirs de l'assistant : la supprimer les effacerait.")],
];
// Les raisons des valeurs (champs-calc et base) : elles se traduisent à part.
export const RAISONS_VALEUR = [N_("texte attendu"), N_("texte de plus de 500 caractères"), N_("nombre attendu"), N_("nombre trop grand"), N_("date attendue (AAAA-MM-JJ)"), N_("date impossible"), N_("oui ou non attendu"), N_("valeur absente de la liste"), N_("valeur illisible")];
export function raisonLisible(raison) {
  if (Array.isArray(raison)) return { cle: RAISONS[raison[0]] || raison[0], vars: raison[1] || {} };
  const t = String(raison || "");
  for (const [re, cle] of MOTIFS_BASE) {
    const m = t.match(re);
    if (m) return { cle, vars: { ...(m.groups || {}) } };
  }
  return { cle: null, texte: t };
}

// ---- Modèle, exemple et compte rendu ----------------------------------------------------------------------------------------------
// Une cellule qui commence par « = », « + », « - », « @ » (ou leurs formes pleine chasse), une tabulation ou un retour chariot serait lue comme
// une formule par un tableur : elle part précédée d'une apostrophe.
export const neutraliserCellule = (v) => {
  const t = v === null || v === undefined ? "" : String(v);
  return /^[=+\-@\t\r＝＋－＠]/.test(t) ? `'${t}` : t;
};
// Tableau → CSV : séparateur « ; » en français (Excel en Europe), « , » en anglais ; BOM pour qu'Excel lise l'UTF-8 ; cellules neutralisées.
export function versCsv(lignes, { sep = ";" } = {}) {
  const cellule = (v) => {
    const t = neutraliserCellule(v);
    return /[";\n\r,\t]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return `﻿${lignes.map((l) => l.map(cellule).join(sep)).join("\r\n")}\r\n`;
}

// Le modèle d'un objet : les en-têtes reconnus et deux lignes d'exemple inventées. `libelle` traduit les en-têtes (tr).
export function modeleImport(objet, { libelle = (x) => x, defs = [] } = {}) {
  const cibles = ciblesImport(objet, defs);
  const exemples = {
    clients: [
      { prenom: "Lea", nom: "Exemple", civilite: "", telephone: "+41 79 000 00 01", email: "lea.exemple@example.com", adresse: "Hotel Exemple, chambre 12", notes: "" },
      { prenom: "Tom", nom: "Modele", civilite: "", telephone: "+33 6 00 00 00 02", email: "", adresse: "", notes: "Arrive le soir" },
    ],
    partenaires: [
      { nom: "Bateaux Exemple", categorie: "Bateau", role: "", personne: "Ana", telephones: "+41 79 000 00 03", emails: "contact@example.com", line: "", web: "", adresse: "", notes: "" },
      { nom: "Guide Modele", categorie: "Guide", role: "", personne: "", telephones: "+33 6 00 00 00 04 / +33 6 00 00 00 05", emails: "", line: "", web: "", adresse: "", notes: "" },
    ],
    tarifs: [
      { partenaire: "Bateaux Exemple", libelle: "Tour du lac", libelle_en: "Lake tour", famille: "excursion", groupe: "", prix_vente: "120", prix_enfant: "60", unite: "par personne", net: "90", net_enfant: "45" },
      { partenaire: "Guide Modele", libelle: "Visite de la vieille ville", libelle_en: "Old town walk", famille: "activite", groupe: "", prix_vente: "45,50", prix_enfant: "", unite: "par personne", net: "", net_enfant: "" },
    ],
  }[objet];
  return [cibles.map((c) => (c.propre ? c.libelle : libelle(c.libelle))), ...exemples.map((e) => cibles.map((c) => (c.propre ? "" : e[c.cle] ?? "")))];
}

// Compte rendu : une ligne par ligne du fichier, son sort et sa raison, puis les cellules d'origine (neutralisées par versCsv).
export function compteRendu(entetes, lignes, resultats, { libelleStatut = (x) => x, raison = (x) => x, colonnes = [] } = {}) {
  const parN = new Map(resultats.map((r) => [r.n, r]));
  return [[...colonnes, ...entetes], ...lignes.map((l, k) => {
    const n = l.rang || k + 2;
    const r = parN.get(n) || { statut: "non_envoyee", raison: "" };
    return [String(n), libelleStatut(r.statut), raison(r), ...l];
  })];
}

// Empreinte SHA-256 d'un fichier (hexadécimal) : reconnaître le même fichier remis après une coupure.
export async function empreinteFichier(octets) {
  const h = await crypto.subtle.digest("SHA-256", octets instanceof Uint8Array ? octets : new Uint8Array(octets));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Lots de 500 lignes au plus, dans l'ordre du fichier.
export const lots = (liste, taille = PLAFONDS.lot) => Array.from({ length: Math.ceil(liste.length / taille) }, (_, i) => liste.slice(i * taille, i * taille + taille));

// Une coupure du réseau (à reprendre) plutôt qu'un refus de la base (à montrer) : message du navigateur ou de PostgREST sans code SQL.
export const estCoupureReseau = (e) => !!e && (e.reseau === true || /Failed to fetch|NetworkError|Load failed|network|fetch failed|timeout|ERR_INTERNET|ECONNRESET/i.test(String(e.message || e)));

// ---- Démonstration : ce que font importer_clients, importer_partenaires, importer_tarifs, sur les données du navigateur ---------------
const refus = (message) => Object.assign(new Error(message), { code: "42501" });
const cleNom = (t) => sansAccents(t).toLowerCase().replace(/[^a-z0-9]/g, "");
const empreinteLigne = (objet, v) => `${objet}|${JSON.stringify(Object.keys(v).filter((k) => k !== "n").sort().map((k) => [k, v[k]]))}`;

// `data` : les tables de la démo ; `droit(entiteId, code)` ; `defs` : champs propres de l'organisation. Rend [{ n, statut, raison, id }].
export function importerLocal({ objet, entiteId, data, droit, defs = [], utilisateurId, importId = null, lignes, uid, maintenant = () => new Date().toISOString() }) {
  if (!droit(entiteId, droitImport(objet))) throw refus("Import refusé : votre rôle ne le permet pas dans cette entreprise.");
  if (!Array.isArray(lignes) || !lignes.length || lignes.length > PLAFONDS.lot) throw new Error("Un envoi compte de 1 à 500 lignes.");
  if (new Set(lignes.map((l) => l.n)).size !== lignes.length) throw new Error("Deux lignes portent le même numéro dans cet envoi.");
  const essai = !importId;
  let imp = null;
  if (!essai) {
    imp = (data.imports || []).find((i) => i.id === importId);
    if (!imp || imp.entite_id !== entiteId || imp.objet !== objet || imp.cree_par !== utilisateurId) throw refus("Import refusé : il appartient à une autre personne ou à une autre entreprise.");
    if (imp.statut !== "en_cours") throw new Error("Cet import est terminé.");
  }
  data.imports_lignes = data.imports_lignes || [];
  // Index faits une fois par lot (comme les index de la base) : sans eux, 10 000 lignes déjà importées coûtaient 500 ms par lot.
  const recues = new Map(data.imports_lignes.filter((l) => l.import_id === importId).map((l) => [l.numero, l]));
  const creees = new Map();
  for (const l of data.imports_lignes) if (l.entite_id === entiteId && l.objet === objet && l.statut === "cree" && !creees.has(l.cle)) creees.set(l.cle, l);
  const noter = (l) => {
    data.imports_lignes.push(l);
    if (l.statut === "cree" && !creees.has(l.cle)) creees.set(l.cle, l);
  };
  const ici = (t) => (data[t] || []).filter((x) => x.entite_id === entiteId);
  const clients = ici("clients");
  const tels = new Map(clients.filter((c) => (c.telephone || "").replace(/\D/g, "").length >= 8).map((c) => [c.telephone.replace(/\D/g, ""), `${c.prenom || ""} ${c.nom}`.trim()]));
  const mails = new Map(clients.filter((c) => c.email).map((c) => [c.email.trim().toLowerCase(), `${c.prenom || ""} ${c.nom}`.trim()]));
  const noms = new Map(clients.map((c) => [cleNom(`${c.prenom || ""}${c.nom}`), `${c.prenom || ""} ${c.nom}`.trim()]).filter(([k]) => k.length >= 3));
  const parts = new Map();
  for (const p of ici("partenaires")) parts.set(cleNom(p.nom), parts.has(cleNom(p.nom)) ? "?" : p.id);
  const nomsParts = new Map(ici("partenaires").map((p) => [cleNom(p.nom), p.nom]));
  const tarifs = new Map(ici("prestations").map((p) => [`${p.partenaire_id || ""}|${cleNom(p.libelle)}`, p.libelle]));
  const peutPrix = droit(entiteId, "partenaires.prix");
  const peutNets = droit(entiteId, "partenaires.nets");
  const res = [];
  for (const x of lignes) {
    const n = x.n;
    const deja = !essai && recues.get(n);
    if (deja) {
      res.push({ n, statut: deja.statut, raison: deja.raison, id: deja.cible_id || null });
      continue;
    }
    let motif = null;
    let doublon = null;
    let cree = null;
    const t = (k) => String(x[k] ?? "").trim();
    if (x.refus) {
      const raison = `illisible dans le fichier : ${String(x.refus).slice(0, 200)}`;
      if (!essai) noter({ import_id: importId, numero: n, entite_id: entiteId, objet, statut: "erreur", raison, cle: `refus|${n}|${x.refus}`, cible_id: null, cible_maj: null, valeurs: {}, cree_le: "" });
      res.push({ n, statut: "erreur", raison, id: null });
      continue;
    }
    if (objet === "clients") {
      const v = { civilite: t("civilite"), prenom: t("prenom"), nom: t("nom"), telephone: t("telephone").replace(/[\s.()-]/g, ""), email: t("email").toLowerCase(), adresse: t("adresse"), notes: t("notes"), champs: x.champs || {} };
      motif = !v.nom ? "nom manquant" : v.nom.length > 150 || v.prenom.length > 100 || v.civilite.length > 30 ? "nom ou prénom trop long" : v.adresse.length > 500 || v.notes.length > 5000 ? "adresse ou notes trop longues" : erreurTelephone(v.telephone) ? (erreurTelephone(v.telephone) === "telephone_longueur" ? "téléphone au mauvais nombre de chiffres pour son pays" : "téléphone sans indicatif international (+…)") : erreurEmail(v.email) ? "e-mail illisible" : null;
      if (!motif) {
        for (const [k, val] of Object.entries(v.champs)) {
          const d = actives(defs, "client").find((y) => y.cle === k);
          if (!d) { motif = `champ propre inconnu « ${k} »`; break; }
          const e = erreurValeur(d, val);
          if (e) { motif = `${d.libelle} : ${e}`; break; }
        }
        const manque = !motif && actives(defs, "client").find((d) => d.obligatoire && !champRempli(v.champs[d.cle]));
        if (manque) motif = `champ obligatoire vide : ${manque.libelle}`;
      }
      const cle = empreinteLigne("clients", v);
      if (!motif) {
        const dejaCree = creees.get(cle);
        const cn = cleNom(`${v.prenom}${v.nom}`);
        doublon = dejaCree ? (dejaCree.import_id === importId ? `même ligne que la ligne ${dejaCree.numero}` : `ligne déjà importée le ${dejaCree.cree_le}`) : v.telephone && tels.has(v.telephone.replace(/\D/g, "")) ? `même téléphone que « ${tels.get(v.telephone.replace(/\D/g, ""))} »` : v.email && mails.has(v.email) ? `même e-mail que « ${mails.get(v.email)} »` : !v.telephone && !v.email && noms.has(cn) ? `même nom que « ${noms.get(cn)} », sans téléphone ni e-mail pour les distinguer` : null;
        if (!doublon) {
          const nom = `${v.prenom} ${v.nom}`.trim() + ` (ligne ${n})`;
          if (v.telephone) tels.set(v.telephone.replace(/\D/g, ""), nom);
          if (v.email) mails.set(v.email, nom);
          if (cn.length >= 3) noms.set(cn, nom);
          if (!essai) {
            const quand = maintenant();
            cree = { id: uid(), created_at: quand, updated_at: quand, entite_id: entiteId, civilite: v.civilite || null, prenom: v.prenom, nom: v.nom, telephone: v.telephone, email: v.email, adresse: v.adresse, notes: v.notes, champs: v.champs, cree_par: utilisateurId };
            data.clients.push(cree);
          }
        }
      }
      x.__cle = cle;
    } else if (objet === "partenaires") {
      const v = { nom: t("nom"), categorie: t("categorie"), role: t("role"), personne: t("personne"), telephones: (x.telephones || []).map((y) => String(y).replace(/[\s.()-]/g, "")).filter(Boolean), emails: (x.emails || []).map((y) => String(y).trim().toLowerCase()).filter(Boolean), line: t("line"), web: t("web"), adresse: t("adresse"), notes: t("notes") };
      motif = !v.nom ? "nom manquant" : v.nom.length > 120 || v.categorie.length > 60 || v.role.length > 120 || v.personne.length > 120 || v.line.length > 80 || v.web.length > 300 ? "une cellule est trop longue" : v.telephones.length > 5 || v.emails.length > 5 ? "cinq téléphones et cinq e-mails au plus" : v.telephones.some(erreurTelephone) ? "téléphone sans indicatif international (+…)" : v.emails.some(erreurEmail) ? "e-mail illisible" : null;
      const cle = empreinteLigne("partenaires", v);
      if (!motif) {
        const dejaCree = creees.get(cle);
        doublon = dejaCree ? (dejaCree.import_id === importId ? `même ligne que la ligne ${dejaCree.numero}` : `ligne déjà importée le ${dejaCree.cree_le}`) : nomsParts.has(cleNom(v.nom)) ? `partenaire déjà présent : « ${nomsParts.get(cleNom(v.nom))} »` : null;
        if (!doublon) {
          nomsParts.set(cleNom(v.nom), `${v.nom} (ligne ${n})`);
          if (!essai) {
            const quand = maintenant();
            cree = { id: uid(), created_at: quand, updated_at: quand, entite_id: entiteId, nom: v.nom, nom_thai: "", categorie: v.categorie, groupe: "", role: v.role, contact: { personne: v.personne, telephones: v.telephones.map((numero) => ({ numero, libelle: "" })), emails: v.emails, line: v.line, web: v.web, adresse: v.adresse }, regles: {}, contrat: {}, notes: v.notes, ordre: Math.max(0, ...(data.partenaires || []).map((p) => p.ordre || 0)) + 1, actif: true, cree_par: utilisateurId };
            data.partenaires.push(cree);
            parts.set(cleNom(v.nom), cree.id);
          }
        }
      }
      x.__cle = cle;
    } else {
      const v = { partenaire: t("partenaire"), famille: t("famille") || "autre", libelle: t("libelle"), libelle_en: t("libelle_en"), groupe: t("groupe"), unite: t("unite"), prix_vente: x.prix_vente ?? null, prix_enfant: x.prix_enfant ?? null, net: x.net ?? null, net_enfant: x.net_enfant ?? null };
      const montantFaux = ["prix_vente", "prix_enfant", "net", "net_enfant"].some((k) => v[k] !== null && (typeof v[k] !== "number" || v[k] < 0 || v[k] >= 1e9 || Math.round(v[k] * 100) / 100 !== v[k]));
      const pid = parts.get(cleNom(v.partenaire));
      motif = !v.partenaire ? "partenaire manquant" : !pid ? `partenaire « ${v.partenaire} » introuvable : importez-le d'abord` : pid === "?" ? `deux partenaires s'appellent « ${v.partenaire} » : renommez l'un d'eux` : !v.libelle ? "libellé manquant" : v.libelle.length > 200 || v.libelle_en.length > 200 || v.groupe.length > 80 ? "une cellule est trop longue" : !["excursion", "activite", "location", "transfert", "frais", "autre"].includes(v.famille) ? "famille inconnue" : !["", "pp", "ad", "ch", "boat", "veh", "day", "ses", "grp", "sup"].includes(v.unite) ? "unité inconnue" : montantFaux ? "montant illisible" : !peutPrix && (v.prix_vente !== null || v.prix_enfant !== null) ? "votre rôle ne permet pas de fixer un prix de vente" : !peutNets && (v.net !== null || v.net_enfant !== null) ? "votre rôle ne permet pas d'écrire les prix nets" : null;
      const cle = empreinteLigne("tarifs", { ...v, partenaire: cleNom(v.partenaire) });
      if (!motif) {
        const cleTarif = `${pid}|${cleNom(v.libelle)}`;
        const dejaCree = creees.get(cle);
        doublon = dejaCree ? (dejaCree.import_id === importId ? `même ligne que la ligne ${dejaCree.numero}` : `ligne déjà importée le ${dejaCree.cree_le}`) : tarifs.has(cleTarif) ? `tarif déjà présent chez ce partenaire : « ${tarifs.get(cleTarif)} »` : null;
        if (!doublon) {
          tarifs.set(cleTarif, `${v.libelle} (ligne ${n})`);
          if (!essai) {
            const quand = maintenant();
            cree = { id: uid(), created_at: quand, updated_at: quand, entite_id: entiteId, partenaire_id: pid, famille: v.famille, groupe: v.groupe, libelle: v.libelle, libelle_en: v.libelle_en, details: v.prix_enfant === null ? {} : { enfant: v.prix_enfant }, prix_vente: v.prix_vente, unite: v.unite, sur_place: false, ordre: Math.max(0, ...(data.prestations || []).map((p) => p.ordre || 0)) + 1, actif: true, option_de: [], cree_par: utilisateurId };
            data.prestations.push(cree);
            if (v.net !== null || v.net_enfant !== null) data.prestations_nets.push({ id: uid(), entite_id: entiteId, prestation_id: cree.id, net: v.net, net_enfant: v.net_enfant, note: "", details: {} });
            cree.__nets = v.net !== null || v.net_enfant !== null ? { net: v.net, net_enfant: v.net_enfant } : {};
          }
        }
      }
      x.__cle = cle;
    }
    const statut = motif ? "erreur" : doublon ? "doublon" : essai ? "nouvelle" : "cree";
    const raison = motif || doublon || "";
    const nets = cree && cree.__nets;
    if (cree) delete cree.__nets;
    if (!essai) noter({ import_id: importId, numero: n, entite_id: entiteId, objet, statut, raison, cle: x.__cle, cible_id: cree ? cree.id : null, cible_maj: cree ? cree.updated_at : null, valeurs: nets || {}, cree_le: new Date(imp.created_at).toLocaleDateString("fr-CH") });
    delete x.__cle;
    res.push({ n, statut, raison, id: cree ? cree.id : null });
  }
  return res;
}

// annuler_import de la démo : rend { retires, gardes: [{ numero, id, raison }] }.
export function annulerLocal({ data, imp, droit, utilisateurId, essai = false, maintenant = () => new Date().toISOString() }) {
  if (!imp || !droit(imp.entite_id, droitImport(imp.objet, "supprimer"))) throw refus("Import refusé : votre rôle ne le permet pas dans cette entreprise.");
  if (imp.statut === "annule") throw new Error("Cet import est déjà annulé.");
  const lignes = (data.imports_lignes || []).filter((l) => l.import_id === imp.id && l.statut === "cree").sort((a, b) => b.numero - a.numero);
  let retires = 0;
  const gardes = [];
  for (const l of lignes) {
    const table = imp.objet === "tarifs" ? "prestations" : imp.objet;
    const fiche = (data[table] || []).find((x) => x.id === l.cible_id);
    let motif = null;
    if (!fiche) motif = imp.objet === "tarifs" ? "tarif déjà supprimé" : "fiche déjà supprimée";
    else if ((fiche.updated_at || fiche.created_at) !== l.cible_maj) motif = imp.objet === "tarifs" ? "tarif modifié depuis l'import" : "fiche modifiée depuis l'import";
    else if (imp.objet === "clients" && (data.dossiers || []).some((d) => d.client_id === fiche.id)) motif = "fiche utilisée par un dossier";
    else if (imp.objet === "clients" && (data.agent_memoire || []).some((m) => m.client_id === fiche.id)) motif = "fiche qui a des souvenirs de l'assistant";
    else if ((data.whatsapp_conversations || []).some((c) => c.client_id === fiche.id || c.partenaire_id === fiche.id)) motif = "fiche reliée à une conversation WhatsApp";
    else if ((data.taches || []).some((t) => t.partenaire_id === fiche.id || t.client_id === fiche.id)) motif = "fiche reliée à une tâche";
    else if (imp.objet === "partenaires" && (data.partenaires_prives || []).some((p) => p.partenaire_id === fiche.id)) motif = "partenaire qui a ses coordonnées de paiement";
    else if (imp.objet === "partenaires" && (data.partenaires_acces || []).some((p) => p.partenaire_id === fiche.id)) motif = "partenaire qui a un accès à son espace";
    else if (imp.objet === "partenaires" && ((data.prestations || []).some((p) => p.partenaire_id === fiche.id) || (data.trajets || []).some((p) => p.partenaire_id === fiche.id) || (data.reservations || []).some((p) => p.partenaire_id === fiche.id) || (data.dossiers || []).some((d) => d.apporteur_id === fiche.id))) motif = "partenaire qui a des tarifs, des trajets ou des réservations";
    else if (imp.objet === "tarifs") {
      const n = (data.prestations_nets || []).find((x) => x.prestation_id === fiche.id);
      const avant = l.valeurs && "net" in l.valeurs ? JSON.stringify({ net: l.valeurs.net, net_enfant: l.valeurs.net_enfant }) : null;
      if ((n ? JSON.stringify({ net: n.net, net_enfant: n.net_enfant }) : null) !== avant) motif = "prix nets modifiés depuis l'import";
      else if ((data.reservations || []).some((r) => r.prestation_id === fiche.id)) motif = "tarif utilisé par une réservation";
    }
    if (motif) {
      gardes.push({ numero: l.numero, id: l.cible_id, raison: motif });
      if (!essai) l.raison = motif;
      continue;
    }
    retires++;
    if (essai) continue;
    data[table] = data[table].filter((x) => x.id !== fiche.id);
    if (imp.objet === "tarifs") data.prestations_nets = (data.prestations_nets || []).filter((x) => x.prestation_id !== fiche.id);
    l.statut = "retiree";
    l.raison = "";
  }
  if (essai) return { retires, gardes, essai: true };
  Object.assign(imp, { statut: "annule", annule_le: maintenant(), annule_par: utilisateurId, retires, gardes: gardes.length });
  return { retires, gardes };
}
