// Export tableur des relevés d'un mois : un classeur Excel (synthèse, services, factures) et un CSV des services. Sans bibliothèque :
// un fichier .xlsx est une archive ZIP de quelques fichiers XML, écrite ici sans compression. Fonctions pures.
import { notesLigne, paiementsEn, moisEn } from "./releves-textes.mjs";
import { totaux, dateCommission } from "./releves-calc.mjs";

const arrondi = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
// Cellules typées : une date et un montant restent des nombres pour le tableur.
const date = (iso) => (iso ? { date: iso.slice(0, 10) } : "");
const argent = (v) => (v === null || v === undefined || v === "" ? "" : { argent: arrondi(v) });

// releves : ceux de relevesDuMois (releves-calc.mjs) ; etats : texte anglais de l'état d'un relevé.
export function feuillesDuMois({ releves, devise, mois, etat }) {
  const nom = (r) => r.nom || "No provider";
  const synthese = [["Partner", "Services", `Sale (${devise})`, `Money in (${devise})`, `Money out (${devise})`, `Balance (${devise})`, `Agency share (${devise})`, `Invoiced (${devise})`, `Still to pay (${devise})`, `Still to receive (${devise})`, "Services without invoice", "Statement"]];
  const rangee = (libelle, t, mention) => [libelle, t.services, argent(t.vente), argent(t.entrees), argent(t.sorties), argent(t.solde), argent(t.part), argent(t.facture), argent(t.reste_net), argent(t.reste_commission), t.sans_facture, mention];
  for (const r of releves) synthese.push(rangee(nom(r), r.totaux, etat(r)));
  synthese.push(rangee(`Total ${moisEn(mois)}`, totaux(releves.flatMap((r) => r.lignes)), ""));
  const services = [["Partner", "Service date", "Booking", "Guest", "Service", "Paid to", "Sale", "Net agreed", "Net paid", "Net paid on", "Commission expected", "Commission received", "Commission received on", "Agency share", "Invoiced", "Invoice numbers", "Currency", "Notes"]];
  const factures = [["Partner", "Number", "Type", "Date", "Amount", "Currency", "Booking", "Service date", "Service"]];
  for (const r of releves) {
    for (const l of r.lignes) {
      const p = paiementsEn(l);
      const dernier = l.net_paye ? l.paye_le : null;
      services.push([nom(r), date(l.date_service), l.dossier, l.client || "", l.libelle, l.sur_place ? "Provider" : "Agency", argent(l.origine === "service" ? l.vente : null), argent(l.net_prevu), argent(l.net_paye), p.length > 1 ? p.map((x) => x.date).join(", ") : date(dernier), argent(l.commission_prevue), argent(l.commission_recue), date(dateCommission(l)), argent(l.origine === "service" ? l.part : null), argent(l.facture), l.factures.map((f) => f.numero).join(", "), devise, notesLigne(l).join(". ")]);
      for (const f of l.factures) factures.push([nom(r), f.numero, f.type === "avoir" ? "Credit note" : "Invoice", date(f.date), argent(f.montant), f.devise || devise, l.dossier, date(l.date_service), l.libelle]);
    }
  }
  return [
    { nom: "Summary", lignes: synthese, largeurs: [30, 10, 14, 16, 16, 14, 18, 14, 16, 18, 12, 30] },
    { nom: "Services", lignes: services, largeurs: [26, 13, 14, 8, 38, 10, 12, 12, 12, 13, 12, 12, 13, 13, 12, 26, 9, 50] },
    { nom: "Invoices", lignes: factures, largeurs: [26, 18, 12, 13, 12, 9, 14, 13, 38] },
  ];
}

// CSV (point-virgule, avec la marque d'ordre des octets pour Excel). Un texte qui commencerait comme une formule est neutralisé.
export function csv(lignes) {
  const cellule = (v) => {
    if (v && typeof v === "object") return v.date || String(v.argent);
    let s = v === null || v === undefined ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + lignes.map((l) => l.map(cellule).join(";")).join("\r\n");
}

const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff￾￿]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colonne = (i) => (i >= 26 ? colonne(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
// Numéro de série d'une date pour Excel (jours depuis le 30.12.1899).
const serie = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

// Styles : 1 date, 2 montant, 3 titre.
function celluleXml(v, ref, titre) {
  if (v === "" || v === null || v === undefined) return "";
  if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
  if (typeof v === "object") return v.date ? `<c r="${ref}" s="1"><v>${serie(v.date)}</v></c>` : `<c r="${ref}" s="2"><v>${v.argent}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${titre ? ' s="3"' : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}
const feuilleXml = ({ lignes, largeurs }) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${largeurs.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${lignes.map((l, i) => `<row r="${i + 1}">${l.map((v, j) => celluleXml(v, `${colonne(j)}${i + 1}`, i === 0)).join("")}</row>`).join("")}</sheetData></worksheet>`;

const ENTETE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export function classeur(feuilles) {
  const fichiers = [
    ["[Content_Types].xml", `${ENTETE}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${feuilles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${ENTETE}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${ENTETE}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${feuilles.map((f, i) => `<sheet name="${xml(f.nom)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${ENTETE}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${feuilles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${feuilles.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${ENTETE}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...feuilles.map((f, i) => [`xl/worksheets/sheet${i + 1}.xml`, feuilleXml(f)]),
  ];
  return zip(fichiers);
}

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

function zip(fichiers) {
  const encodeur = new TextEncoder();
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
  const corps = [];
  const index = [];
  let position = 0;
  for (const [nom, texte] of fichiers) {
    const n = encodeur.encode(nom);
    const d = encodeur.encode(texte);
    const commun = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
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
