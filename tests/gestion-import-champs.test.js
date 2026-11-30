// tests/gestion-import-champs.test.js : import de tableurs (AU-02) et champs de l'agence (AU-07). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const imp = () => import("../src/gestion/js/import-calc.mjs");
const chp = () => import("../src/gestion/js/champs-calc.mjs");
const SRC = path.join(__dirname, "..", "src", "gestion");

// Un petit zip écrit à la main (pour fabriquer un XLSX de test) : entrées stockées ou compressées (deflate brut).
function zip(fichiers, { compresser = true, mentir = {} } = {}) {
  const locaux = [];
  const centraux = [];
  let offset = 0;
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const brut = Buffer.from(contenu, "utf8");
    const donnees = compresser ? zlib.deflateRawSync(brut) : brut;
    const n = Buffer.from(nom, "utf8");
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(compresser ? 8 : 0, 8);
    const annonce = mentir[nom] ?? brut.length;
    l.writeUInt32LE(donnees.length, 18); l.writeUInt32LE(annonce, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(compresser ? 8 : 0, 10);
    c.writeUInt32LE(donnees.length, 20); c.writeUInt32LE(annonce, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locaux.push(l, n, donnees);
    centraux.push(c, n);
    offset += 30 + n.length + donnees.length;
  }
  const central = Buffer.concat(centraux);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(Object.keys(fichiers).length, 8); fin.writeUInt16LE(Object.keys(fichiers).length, 10);
  fin.writeUInt32LE(central.length, 12); fin.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locaux, central, fin]));
}
const XLSX = {
  "[Content_Types].xml": '<?xml version="1.0"?><Types/>',
  "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="Clients" sheetId="1" r:id="rId7"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId7" Type="worksheet" Target="worksheets/feuille.xml"/></Relationships>',
  "xl/sharedStrings.xml": '<sst><si><t>Prénom</t></si><si><t>Nom</t></si><si><t>Téléphone</t></si><si><r><t>Léa</t></r><r><t xml:space="preserve"> Marie</t></r></si><si><t>Exemple &amp; Cie</t></si><si><t>Arrivée</t></si></sst>',
  "xl/styles.xml": '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  "xl/worksheets/feuille.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="E1" t="s"><v>5</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="inlineStr"><is><t>+41 79 000 00 01</t></is></c><c r="E2" s="1"><v>46023</v></c></row><row r="4"><c r="B4" t="str"><v>Seul</v></c><c r="D4"><v>12.5</v></c></row></sheetData></worksheet>',
};

test("encodages : UTF-8 avec et sans BOM, Windows-1252, UTF-16", async () => {
  const { decoderOctets } = await imp();
  assert.deepEqual(decoderOctets(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from("Prénom")])), { texte: "Prénom", encodage: "UTF-8 (BOM)" });
  assert.equal(decoderOctets(Buffer.from("Zoé;Noël")).texte, "Zoé;Noël");
  assert.deepEqual(decoderOctets(new Uint8Array([0x5a, 0x6f, 0xe9, 0x3b, 0x80])), { texte: "Zoé;€", encodage: "Windows-1252" });
  assert.equal(decoderOctets(new Uint8Array([0x8c, 0x75, 0x76, 0x72, 0x65, 0x20, 0x93, 0x61, 0x94, 0x20, 0x96, 0x20, 0x9c])).texte, "Œuvre “a” – œ", "toute la plage 0x80 à 0x9F, sans dépendre de l'ICU de Node");
  assert.equal(decoderOctets(new Uint8Array([0xff, 0xfe, ...Buffer.from("Léa", "utf16le")])).texte, "Léa");
});

test("CSV : séparateur deviné, guillemets, retours à la ligne et séparateur dans une cellule", async () => {
  const { lireCsv, detecterSeparateur } = await imp();
  assert.equal(detecterSeparateur("a;b;c\n1;2;3"), ";");
  assert.equal(detecterSeparateur("a,b,c\r\n1,2,3"), ",");
  assert.equal(detecterSeparateur("a\tb\tc\n1\t2,5\t3"), "\t");
  assert.equal(detecterSeparateur('nom;note\n"Dupont, Marc";"a;b"\nX;Y'), ";");
  const t = 'Nom;Notes\r\n"Dupont; Marc";"Ligne 1\r\nLigne 2, avec ""guillemets"""\r\n\r\nNg;\n';
  const lu = lireCsv(t);
  assert.deepEqual(lu.map((l) => [...l]), [["Nom", "Notes"], ["Dupont; Marc", 'Ligne 1\nLigne 2, avec "guillemets"'], ["Ng", ""]]);
  assert.deepEqual(lu.map((l) => l.rang), [1, 2, 4], "la ligne vide sautée ne décale pas le rang de « Ng »");
});

test("XLSX lu sans bibliothèque : chaînes partagées, texte en ligne, dates au format date, colonnes sautées", async () => {
  const { lireXlsx, lireFichier } = await imp();
  for (const compresser of [true, false]) {
    const lignes = await lireXlsx(zip(XLSX, { compresser }));
    assert.deepEqual(lignes.map((l) => l.rang), [1, 2, 4]);
    assert.deepEqual(lignes.map((l) => [...l]), [["Prénom", "Nom", "Téléphone", "", "Arrivée"], ["Léa Marie", "Exemple & Cie", "+41 79 000 00 01", "", "2026-01-01"], ["", "Seul", "", "12.5"]]);
  }
  const lu = await lireFichier(zip(XLSX), "clients.xlsx");
  assert.equal(lu.format, "XLSX");
  assert.equal((await lireFichier(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), "vieux.xls")).erreur, "format");
  assert.equal((await lireFichier(new Uint8Array(0))).erreur, "vide");
  assert.equal((await lireFichier(new Uint8Array(5 * 1024 * 1024 + 1))).erreur, "trop_gros");
  assert.equal((await lireFichier(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).erreur, "illisible");
});

test("XLSX piégé : une entrée qui se décompresse au-delà du plafond est refusée", async () => {
  const { lireFichier } = await imp();
  const gros = { ...XLSX, "xl/worksheets/feuille.xml": `<worksheet><sheetData>${"<row><c><v>1</v></c></row>".repeat(1)}</sheetData></worksheet>${" ".repeat(21 * 1024 * 1024)}` };
  assert.equal((await lireFichier(zip(gros))).erreur, "trop_gros");
});

test("XLSX qui ment sur sa taille décompressée : arrêté dès le dépassement, sans tout décompresser (R388-07)", async () => {
  const { lireFichier } = await imp();
  const feuille = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Nom</t></is></c></row></sheetData></worksheet>${" ".repeat(15 * 1024 * 1024)}`;
  const avant = process.memoryUsage().arrayBuffers;
  const t0 = performance.now();
  const lu = await lireFichier(zip({ ...XLSX, "xl/worksheets/feuille.xml": feuille }, { mentir: { "xl/worksheets/feuille.xml": 100 } }));
  const ms = performance.now() - t0;
  assert.equal(lu.erreur, "trop_gros");
  assert.ok(ms < 2000, `${ms} ms`);
  assert.ok(process.memoryUsage().arrayBuffers - avant < 8 * 1024 * 1024, "la mémoire ne reçoit pas les 15 Mo décompressés");
});

test("caractère nul ou de contrôle loin dans un CSV, ou &#0; dans un XLSX : retiré avant l'envoi (R388-10)", async () => {
  const { lireFichier, preparerLignes } = await imp();
  const csv = `Nom;Notes\n${Array.from({ length: 60 }, (_, i) => `Client${i};${"x".repeat(40)}`).join("\n")}\nAvec\u0000nul;note\u0007bip\n`;
  const lu = await lireFichier(Buffer.from(csv));
  const p = preparerLignes(lu.lignes.slice(1), ["nom", "notes"], "clients");
  const der = p[p.length - 1].valeurs;
  assert.deepEqual([der.nom, der.notes], ["Avecnul", "notebip"]);
  const x = await lireFichier(zip({ ...XLSX, "xl/worksheets/feuille.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Nom&#0;&#x7;</t></is></c></row></sheetData></worksheet>' }));
  assert.deepEqual([...x.lignes[0]], ["Nom"]);
});

test("XLSX : la première feuille visible est lue, pas une feuille masquée placée avant elle, et son nom est rendu (R388-12)", async () => {
  const { lireFichier } = await imp();
  const masquee = {
    ...XLSX,
    "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="Brouillon" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Clients &amp; co" sheetId="2" r:id="rId7"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/cachee.xml"/><Relationship Id="rId7" Type="worksheet" Target="worksheets/feuille.xml"/></Relationships>',
    "xl/worksheets/cachee.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>LIGNE CACHEE</t></is></c></row></sheetData></worksheet>',
  };
  const lu = await lireFichier(zip(masquee));
  assert.equal(lu.lignes[0][0], "Prénom");
  assert.equal(lu.feuille, "Clients & co");
});

test("correspondance devinée par les en-têtes en français et en anglais, la retenue d'abord, chaque champ une fois", async () => {
  const { devinerCorrespondance, obligatoiresManquants, correspondanceARetenir } = await imp();
  assert.deepEqual(devinerCorrespondance(["Prénom", "Nom", "Téléphone portable", "E-mail", "Hôtel", "Remarques", "Divers"], "clients"), ["prenom", "nom", "telephone", "email", "adresse", "notes", ""]);
  assert.deepEqual(devinerCorrespondance(["First name", "Last name", "Phone", "Email address", "Comments"], "clients"), ["prenom", "nom", "telephone", "email", "notes"]);
  assert.deepEqual(devinerCorrespondance(["Tel", "Mobile"], "clients"), ["telephone", ""]);
  assert.deepEqual(devinerCorrespondance(["Col A", "Tel"], "clients", { retenue: { "Col A": "nom", Tel: "" } }), ["nom", ""]);
  assert.deepEqual(devinerCorrespondance(["Supplier", "Tour", "Price", "Child price", "Unit", "Net"], "tarifs"), ["partenaire", "libelle", "prix_vente", "prix_enfant", "unite", "net"]);
  const defs = [{ id: "1", objet: "client", cle: "passeport", libelle: "N° de passeport", type: "texte" }];
  assert.deepEqual(devinerCorrespondance(["Nom", "N° de passeport"], "clients", { defs }), ["nom", "champ:passeport"]);
  assert.deepEqual(obligatoiresManquants("tarifs", ["partenaire"]).map((c) => c.cle), ["libelle"]);
  assert.deepEqual(correspondanceARetenir(["Nom", ""], ["nom", ""]), { Nom: "nom" });
});

test("téléphones : format international, indicatif choisi pour les numéros locaux, rien deviné sans lui", async () => {
  const { normaliserTelephone } = await imp();
  assert.deepEqual(normaliserTelephone("+41 79 123 45 67"), { valeur: "+41791234567", erreur: null });
  assert.deepEqual(normaliserTelephone("0041 (79) 123-45-67"), { valeur: "+41791234567", erreur: null });
  assert.deepEqual(normaliserTelephone("079 123 45 67", "+41"), { valeur: "+41791234567", erreur: null });
  assert.deepEqual(normaliserTelephone("06 12 34 56 78", "33"), { valeur: "+33612345678", erreur: null });
  assert.deepEqual(normaliserTelephone("41791234567", "+41"), { valeur: "+41791234567", erreur: null }, "indicatif déjà écrit sans « + » : pas ajouté deux fois");
  assert.equal(normaliserTelephone("079 123 45 67").erreur, "telephone_sans_indicatif");
  assert.equal(normaliserTelephone("06 1234 5678", "+39").valeur, "+390612345678", "Italie : le 0 reste (règle de la PR 375)");
  assert.equal(normaliserTelephone("791234567", "+41").erreur, "telephone_sans_indicatif", "sans 0 ni indicatif, rien n'est deviné");
  assert.equal(normaliserTelephone("+41 79 123 45").erreur, "telephone_longueur");
  assert.equal(normaliserTelephone("6.6812345678E+10").erreur, "telephone_scientifique");
  assert.deepEqual(normaliserTelephone(""), { valeur: "" });
});

test("nombres à virgule ou à point, milliers, devises ; dates en plusieurs formats", async () => {
  const { lireNombre, lireDate, ordreDates, lireOuiNon, lireFamille, lireUnite } = await imp();
  const cas = { "12,5": 12.5, "12.5": 12.5, "1 200,50": 1200.5, "1,200.50": 1200.5, "1.200,50": 1200.5, "1'200": 1200, "1,200": 1200, "1.200": 1200, "0,5": 0.5, "฿1,500": 1500, "CHF 80.–": 80, "-3": -3, "": undefined, douze: null, "1,2,3": 123 };
  for (const [t, v] of Object.entries(cas)) assert.equal(lireNombre(t), v, t);
  assert.equal(lireDate("2026-12-03"), "2026-12-03");
  assert.equal(lireDate("03/12/2026"), "2026-12-03");
  assert.equal(lireDate("03.12.26"), "2026-12-03");
  assert.equal(lireDate("12/03/2026", "mja"), "2026-12-03");
  assert.equal(lireDate("3 décembre 2026"), "2026-12-03");
  assert.equal(lireDate("December 3rd, 2026"), "2026-12-03");
  assert.equal(lireDate("46359"), "2026-12-03");
  assert.equal(lireDate("31/02/2026"), null);
  assert.equal(ordreDates(["05/23/2026", "01/02/2026"]), "mja");
  assert.equal(ordreDates(["23/05/2026", "01/02/2026"]), "jma");
  assert.equal(lireOuiNon("Oui"), true);
  assert.equal(lireOuiNon("no"), false);
  assert.equal(lireOuiNon("peut-être"), null);
  assert.equal(lireFamille("Activités"), "activite");
  assert.equal(lireFamille(""), "autre");
  assert.equal(lireFamille("Croisière"), null);
  assert.equal(lireUnite("Per person"), "pp");
  assert.equal(lireUnite(""), "");
  assert.equal(lireUnite("par mois"), null);
});

test("préparation des lignes : clients avec champs de l'agence, partenaires, tarifs ; doublons dans le fichier", async () => {
  const { preparerLignes, doublonsDansLeFichier } = await imp();
  const defs = [
    { id: "a", objet: "client", cle: "regime", libelle: "Régime", type: "liste", choix: ["Végétarien", "Sans gluten"], obligatoire: true },
    { id: "b", objet: "client", cle: "arrivee", libelle: "Arrivée", type: "date" },
    { id: "c", objet: "client", cle: "vip", libelle: "VIP", type: "oui_non" },
  ];
  const choix = ["prenom", "nom", "telephone", "email", "champ:regime", "champ:arrivee", "champ:vip"];
  const p = preparerLignes([
    ["Léa", "Exemple", "079 000 00 01", "LEA@Example.com", "végétarien", "03/12/2026", "oui"],
    ["Tom", "", "+33 6 00 00 00 02", "", "Sans gluten", "", ""],
    ["Ana", "Fictive", "+41 79 000 00 01", "pas-un-mail", "Paléo", "31/02/2026", "peut-être"],
    ["Léa", "Exemple", "+41790000001", "", "Végétarien", "", ""],
  ], choix, "clients", { indicatif: "+41", defs });
  assert.deepEqual(p[0].valeurs, { n: 2, prenom: "Léa", nom: "Exemple", telephone: "+41790000001", email: "lea@example.com", champs: { regime: "Végétarien", arrivee: "2026-12-03", vip: true } });
  assert.deepEqual(p[1].erreurs.map((e) => e[0]), ["nom_manquant"]);
  assert.deepEqual(p[2].erreurs.map((e) => e[0]), ["email", "champ_illisible", "champ_valeur", "champ_illisible"]);
  assert.deepEqual([...doublonsDansLeFichier(p, "clients")], [[5, 2]]);
  const parts = preparerLignes([["Bateaux", "+41 79 000 00 03 / 079 000 00 04", "a@example.com; b@example.com"]], ["nom", "telephones", "emails"], "partenaires", { indicatif: "41" });
  assert.deepEqual(parts[0].valeurs, { n: 2, nom: "Bateaux", telephones: ["+41790000003", "+41790000004"], emails: ["a@example.com", "b@example.com"] });
  const t = preparerLignes([["Bateaux", "Tour", "Excursions", "1 200,50", "par personne", "90"], ["Bateaux", "Faux", "", "douze", "", ""]], ["partenaire", "libelle", "famille", "prix_vente", "unite", "net"], "tarifs");
  assert.deepEqual(t[0].valeurs, { n: 2, partenaire: "Bateaux", libelle: "Tour", famille: "excursion", unite: "pp", prix_vente: 1200.5, net: 90 });
  assert.deepEqual(t[1].erreurs.map((e) => e[0]), ["montant"]);
});

test("sécurité : formules neutralisées à l'export du modèle et du compte rendu", async () => {
  const { neutraliserCellule, versCsv, modeleImport, compteRendu } = await imp();
  for (const f of ["=HYPERLINK(\"http://x\")", "+1+1", "-2", "@SUM(A1)", "＠SUM(A1)", "＝1", "\tx", "\rx"]) assert.equal(neutraliserCellule(f)[0], "'", f);
  assert.equal(neutraliserCellule("Léa"), "Léa");
  const csv = versCsv([["a;b", 'c"d', "=1+1"], ["", "x\ny", "+41 79"]], { sep: ";" });
  assert.equal(csv, '﻿"a;b";"c""d";\'=1+1\r\n;"x\ny";\'+41 79\r\n');
  const modele = modeleImport("clients");
  assert.equal(modele[0][0], "Nom");
  assert.ok(modele.slice(1).every((l) => l.join(" ").match(/Exemple|Modele/)), "le modèle n'a que des lignes inventées");
  assert.ok(versCsv(modele).includes("'+41 79 000 00 01"), "le téléphone du modèle est neutralisé (il commence par +)");
  const cr = compteRendu(["Nom"], [["=cmd|' /C calc'!A0"]], [{ n: 2, statut: "erreur", raison: "x" }], { colonnes: ["Ligne", "Statut", "Raison"] });
  assert.ok(versCsv(cr).includes("'=cmd"), "une cellule du fichier recopiée dans le compte rendu est neutralisée");
});

test("raisons de la base traduisibles", async () => {
  const { raisonLisible } = await imp();
  assert.deepEqual(raisonLisible("même téléphone que « Léa Exemple (ligne 4) »"), { cle: "Même téléphone que « {nom} ».", vars: { nom: "Léa Exemple (ligne 4)" } });
  assert.deepEqual(raisonLisible("ligne déjà importée le 29.11.2026"), { cle: "Ligne déjà importée le {date}.", vars: { date: "29.11.2026" } });
  assert.deepEqual(raisonLisible("Régime : valeur absente de la liste"), { cle: "{champ} : {raison}.", vars: { champ: "Régime", raison: "valeur absente de la liste" } });
  assert.deepEqual(raisonLisible(["doublon_fichier", { n: 3 }]), { cle: "Même client, partenaire ou tarif que la ligne {n} du fichier.", vars: { n: 3 } });
  assert.equal(raisonLisible("inconnue").texte, "inconnue");
});

test("démonstration : import par lots idempotent, refus sans droit, annulation de ce qui n'a pas bougé", async () => {
  const { importerLocal, annulerLocal } = await imp();
  let i = 0;
  const uid = () => `id-${++i}`;
  const data = { clients: [], partenaires: [], prestations: [], prestations_nets: [], dossiers: [], reservations: [], trajets: [], imports: [], imports_lignes: [] };
  const droits = new Set(["clients.ecrire", "clients.supprimer", "partenaires.ecrire"]);
  const droit = (_e, c) => droits.has(c);
  assert.throws(() => importerLocal({ objet: "tarifs", entiteId: "E", data, droit: () => false, lignes: [{ n: 2 }], uid }), /refusé/);
  const lignes = [{ n: 2, nom: "Exemple", prenom: "Léa", telephone: "+41790000001" }, { n: 3, nom: "Modele", email: "tom@example.com" }, { n: 4, nom: "Exemple", prenom: "Lea", telephone: "+41790000001" }, { n: 5, nom: "", refus: "montant" }];
  const essai = importerLocal({ objet: "clients", entiteId: "E", data, droit, lignes, uid, utilisateurId: "U" });
  assert.deepEqual(essai.map((x) => x.statut), ["nouvelle", "nouvelle", "doublon", "erreur"]);
  assert.equal(data.clients.length, 0);
  data.imports.push({ id: "I1", entite_id: "E", objet: "clients", cree_par: "U", statut: "en_cours", created_at: "2026-11-29T10:00:00Z", lignes: 4 });
  const r1 = importerLocal({ objet: "clients", entiteId: "E", data, droit, lignes, uid, utilisateurId: "U", importId: "I1", maintenant: () => "2026-11-29T10:00:01Z" });
  assert.deepEqual(r1.map((x) => x.statut), ["cree", "cree", "doublon", "erreur"]);
  assert.deepEqual(importerLocal({ objet: "clients", entiteId: "E", data, droit, lignes, uid, utilisateurId: "U", importId: "I1" }), r1, "lot renvoyé après coupure : même résultat");
  assert.equal(data.clients.length, 2);
  assert.throws(() => importerLocal({ objet: "clients", entiteId: "E", data, droit, lignes, uid, utilisateurId: "AUTRE", importId: "I1" }), /autre personne/);
  data.clients[0].updated_at = "2026-11-30T08:00:00Z";
  assert.throws(() => annulerLocal({ data, imp: data.imports[0], droit: () => false }), /refusé/);
  const ann = annulerLocal({ data, imp: data.imports[0], droit, utilisateurId: "U" });
  assert.equal(ann.retires, 1);
  assert.deepEqual(ann.gardes.map((g) => g.raison), ["fiche modifiée depuis l'import"]);
  assert.equal(data.clients.length, 1);
});

test("10 000 lignes : lecture et préparation mesurées", async () => {
  const { lireFichier, preparerLignes, devinerCorrespondance, doublonsDansLeFichier } = await imp();
  const csv = ["Prénom;Nom;Téléphone;E-mail;Remarques", ...Array.from({ length: 10000 }, (_, i) => `Test;Client${i};+41 79 ${String(1000000 + i).replace(/(\d{3})(\d{2})(\d{2})/, "$1 $2 $3")};c${i}@example.com;"note ${i}, ""ok"""`)].join("\r\n");
  const t0 = performance.now();
  const lu = await lireFichier(Buffer.from(csv), "gros.csv");
  const [entetes, ...donnees] = lu.lignes;
  const choix = devinerCorrespondance(entetes, "clients");
  const p = preparerLignes(donnees, choix, "clients");
  doublonsDansLeFichier(p, "clients");
  const ms = performance.now() - t0;
  assert.equal(p.length, 10000);
  assert.equal(p.filter((x) => x.erreurs.length).length, 0);
  console.log(`  10 000 lignes CSV (${(csv.length / 1024).toFixed(0)} ko) lues et préparées en ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000, `${ms} ms`);
});

test("champs de l'agence : valeurs contrôlées comme en base, clé tirée du libellé, champ masqué gardé", async () => {
  const c = await chp();
  const liste = { type: "liste", choix: ["A", "B"] };
  assert.equal(c.erreurValeur({ type: "texte" }, "x".repeat(501)), "texte de plus de 500 caractères");
  assert.equal(c.erreurValeur({ type: "nombre" }, "2"), "nombre attendu");
  assert.equal(c.erreurValeur({ type: "date" }, "2026-02-30"), "date impossible");
  assert.equal(c.erreurValeur({ type: "date" }, "2026-02-28"), null);
  assert.equal(c.erreurValeur({ type: "oui_non" }, "oui"), "oui ou non attendu");
  assert.equal(c.erreurValeur(liste, "C"), "valeur absente de la liste");
  assert.equal(c.erreurValeur(liste, null), null);
  assert.equal(c.cleDepuisLibelle("N° de passeport"), "n_de_passeport");
  assert.equal(c.cleDepuisLibelle("Régime", ["regime"]), "regime_2");
  assert.equal(c.cleDepuisLibelle("2e adresse"), "champ_2e_adresse");
  assert.deepEqual(c.valeurDepuisSaisie({ type: "nombre" }, "1 200,5"), { valeur: 1200.5 });
  assert.deepEqual(c.valeurDepuisSaisie({ type: "oui_non" }, "non"), { valeur: false });
  assert.deepEqual(c.valeurDepuisSaisie({ type: "nombre" }, "abc"), { erreur: "nombre attendu" });
  const defs = [{ id: "1", objet: "client", cle: "a", type: "texte", ordre: 10 }, { id: "2", objet: "client", cle: "b", type: "texte", ordre: 20 }, { id: "3", objet: "client", cle: "cache", type: "texte", masque_le: "2026-11-29" }];
  assert.deepEqual(c.champsAEcrire({ a: "x", cache: "garde" }, { a: "", b: "y" }, defs, "client"), { cache: "garde", b: "y" });
  assert.equal(c.champsAEcrire({ a: "x" }, { a: "x", b: "" }, defs, "client"), null, "rien de changé : rien n'est écrit");
  assert.deepEqual(c.deplacerChamp(defs, "client", "2", -1), [{ id: "2", ordre: 10 }, { id: "1", ordre: 20 }]);
  assert.equal(c.erreurChampsEcrits(defs, "client", { cache: "garde" }, {}), "La valeur d'un champ supprimé reste gardée : elle ne s'efface pas ici.");
  assert.match(c.erreurChampsEcrits(defs, "client", {}, { inconnu: 1 }), /inconnu/);
  const vingt = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, objet: "dossier", cle: `x${i}` }));
  assert.deepEqual(c.erreursDefinition({ objet: "dossier", libelle: "Point de vente", type: "texte", choix: [] }, vingt), ["Vingt champs actifs au plus sur une même fiche."]);
  assert.deepEqual(c.erreursDefinition({ objet: "dossier", libelle: "Liste", type: "liste", choix: ["A", "a"] }, []), ["Deux choix de la liste sont identiques."]);
  assert.equal(c.texteRecherche([{ objet: "client", cle: "p", type: "texte", libelle: "P" }], "client", { p: "X123" }), "X123");
  assert.deepEqual(c.aCompleter([{ objet: "dossier", cle: "pv", obligatoire: true, libelle: "PV" }], "dossier", {}).map((d) => d.cle), ["pv"]);
});

test("écrans : aucune valeur du fichier par innerHTML, feuille de style sur les jetons de :root", () => {
  for (const f of ["js/views/import.mjs", "js/views/champs.mjs", "js/import-calc.mjs", "js/champs-calc.mjs"]) {
    const t = fs.readFileSync(path.join(SRC, f), "utf8");
    assert.doesNotMatch(t, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
  }
  const css = fs.readFileSync(path.join(SRC, "css/import.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, "aucune couleur en dur");
  const sansMedia = css.replace(/@media[^{]*\{/g, "");
  assert.deepEqual(sansMedia.match(/\b\d+(\.\d+)?(px|rem|em)\b/g), null, "aucune longueur en dur hors des points de rupture");
  assert.ok(/var\(--cible\)/.test(css) && /var\(--texte-s\)/.test(css) && /var\(--rayon-carte\)/.test(css));
});

test("Zwald sans champ : les vues n'insèrent rien tant qu'aucune définition active n'existe", () => {
  const t = fs.readFileSync(path.join(SRC, "js/views/champs.mjs"), "utf8");
  assert.match(t, /if \(!ancre \|\| !actives\(defs, objet\)\.length\) return;/);
  for (const [f, n] of [["js/views/clients.mjs", 3], ["js/views/dossier.mjs", 3], ["js/views/reservations.mjs", 3]]) {
    const v = fs.readFileSync(path.join(SRC, f), "utf8");
    assert.ok((v.match(/ChampsPropres|propres[DR]?\./g) || []).length >= n, f);
  }
});
