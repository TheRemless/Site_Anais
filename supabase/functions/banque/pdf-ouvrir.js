// Relevé en PDF protégé par mot de passe (14.12.2026) : la lecture par Claude refuse un PDF verrouillé. Il est ouvert ici avec le mot de passe
// du compte, le même que pour l'export Excel, et c'est la copie ouverte qui part. Rien n'est gardé ni journalisé.
// Logique pure, testée par tests/gestion-banque-pdf-ouvrir.test.js.
import { PDFDocument } from "../../vendor/pdf-lib.js";

export class ErreurPdf extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Ouvrir un PDF le charge en entier plusieurs fois en mémoire : à 8 Mo, la fonction dépasse ses 256 Mo (mesuré le 14.12.2026). Un relevé
// ordinaire pèse quelques centaines de Ko.
export const MAX_OCTETS_PROTEGE = 3 * 1024 * 1024;

// Un PDF protégé porte toujours /Encrypt en clair dans sa fin de fichier.
export const estProtege = (octets) => {
  const mot = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74];
  for (let i = octets.indexOf(mot[0]); i >= 0; i = octets.indexOf(mot[0], i + 1)) if (mot.every((c, j) => octets[i + j] === c)) return true;
  return false;
};

// Rend les octets tels quels si le PDF est libre, sinon une copie sans verrou. Le mot de passe vide ouvre un PDF dont seuls les droits
// (impression, copie) sont verrouillés.
export async function ouvrirPdf(octets, mdp) {
  if (!estProtege(octets)) return octets;
  if (octets.length > MAX_OCTETS_PROTEGE) throw new ErreurPdf("pdf_protege_trop_gros");
  for (const password of mdp ? [mdp, ""] : [""]) {
    try {
      const doc = await PDFDocument.load(octets, { password, updateMetadata: false });
      // Seules les pages sont recopiées dans un document neuf : enregistré tel quel, le PDF garderait le dictionnaire du verrou et l'ancienne
      // table de renvois (PDF 1.5 et plus), qui le cite encore.
      const neuf = await PDFDocument.create({ updateMetadata: false });
      for (const page of await neuf.copyPages(doc, doc.getPageIndices())) neuf.addPage(page);
      return await neuf.save();
    } catch (e) {
      if (!/password/i.test(String(e?.message))) throw new ErreurPdf("pdf_protege");
    }
  }
  throw new ErreurPdf(mdp ? "mot_de_passe" : "mot_de_passe_manquant");
}

// Par tranches : un appel avec tout un fichier en arguments déborde la pile.
export function versBase64(octets) {
  let texte = "";
  for (let i = 0; i < octets.length; i += 0x8000) texte += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(texte);
}
