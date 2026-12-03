// Tous les relevés ou toutes les factures du mois en un geste. La propriété : l'archive contient exactement un PDF valide par partenaire
// choisi, ni plus ni moins, fabriqué avec la même demande (donc les mêmes chiffres) que le PDF individuel. Jeux d'essai inventés ; le rendu
// html2canvas est remplacé par un fabricant qui écrit un vrai PDF avec construirePdf et garde la demande reçue.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { construireZip, nomsUniques, crc32 } from "../src/gestion/js/zip-simple.mjs";
import { construirePdf } from "../src/gestion/js/pdf-simple.mjs";
import { relevesDuMois, calculerLigne } from "../src/gestion/js/releves-calc.mjs";
import { notesLigne } from "../src/gestion/js/releves-textes.mjs";
import { releveLignesLocales, relevesListe, preparerReleveLocal, envoyerRelevesLocal, noterTelechargementLocal } from "../src/gestion/js/releves-local.mjs";
import { feuillesDuMois } from "../src/gestion/js/releves-tableur.mjs";
import { enchainer, groupesDe } from "../src/gestion/js/releves-pages.mjs";
import { emettreToutes, fichierSur, nomReleve, selection, versionAJour, preparerLot, verifierLot, documentPartenaire, documentsDuLot, syntheseDe, fabriquerDocuments, archive, archiveFactures } from "../src/gestion/js/releves-lot.mjs";

const MOIS = "2026-11";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

// Lecture d'une archive « stored » : chaque fichier annoncé dans l'index, avec sa taille et son CRC vérifiés.
function lireZip(o) {
  const v = new DataView(o.buffer, o.byteOffset, o.byteLength);
  const fin = o.length - 22;
  assert.equal(v.getUint32(fin, true), 0x06054b50);
  let p = v.getUint32(fin + 16, true);
  const sortie = [];
  for (let i = 0; i < v.getUint16(fin + 10, true); i++) {
    assert.equal(v.getUint32(p, true), 0x02014b50);
    const [drapeau, methode] = [v.getUint16(p + 8, true), v.getUint16(p + 10, true)];
    assert.deepEqual([drapeau, methode], [0x800, 0], "noms en UTF-8, sans compression");
    const [crc, taille, n, local] = [v.getUint32(p + 16, true), v.getUint32(p + 24, true), v.getUint16(p + 28, true), v.getUint32(p + 42, true)];
    const nom = new TextDecoder().decode(o.subarray(p + 46, p + 46 + n));
    assert.equal(v.getUint32(local, true), 0x04034b50);
    const debut = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const octets = o.subarray(debut, debut + taille);
    assert.equal(crc32(octets), crc, `CRC de ${nom}`);
    sortie.push({ nom, octets, date: v.getUint16(p + 14, true) });
    p += 46 + n;
  }
  assert.equal(p, fin);
  return sortie;
}

// Une agence de démonstration : un service payé sur place par partenaire, au mois de novembre.
function agence(noms, extra = () => {}) {
  const d = {
    reglages: { e1: { devise: "EUR", emetteur: { nom: "Example Agency" }, fiduciaire: { disponible: true, releves: true } } },
    partenaires: noms.map((nom, i) => ({ id: `p${i}`, entite_id: "e1", nom, contact: {} })),
    clients: [{ id: "c1", prenom: "Jane", nom: "Example" }],
    dossiers: [{ id: "d1", ref: "EX-1", client_id: "c1" }],
    reservations: noms.map((_, i) => ({ id: `r${i}`, entite_id: "e1", dossier_id: "d1", partenaire_id: `p${i}`, libelle: `Service ${i}`, date_service: "2026-11-10", montant_vente: 1000 + i, paye_sur_place: true, statut: "confirme" })),
    reservations_nets: noms.map((_, i) => ({ reservation_id: `r${i}`, commission_prevue: 100 + i, commission_recue: 100 + i, commission_recue_le: "2026-11-12" })),
    documents: [],
    paiements: [],
    fiduciaire_factures: [],
    fiduciaire_releves: [],
  };
  extra(d);
  let horloge = 0;
  const ctx = () => ({ droit: () => true, voitTout: () => true, resumeDe: () => ({ total: 0, recu: 0 }), utilisateurId: "u1", aujourdhui: "2026-12-03", maintenant: `2026-12-03T10:00:${String(horloge++ % 60).padStart(2, "0")}Z` });
  const lister = async () => relevesListe(d, ctx(), "e1", MOIS);
  const preparer = async (cle) => preparerReleveLocal(d, ctx(), "e1", cle, MOIS);
  const relire = async () => relevesDuMois(releveLignesLocales(d, ctx(), "e1", MOIS), await lister());
  return { d, ctx, lister, preparer, relire, aImprimer: (releve) => versionAJour({ releve, preparer, lister }) };
}

// Le geste entier, comme l'écran : préparer, fabriquer, vérifier, réunir.
async function geste(a, { exclus = new Set(), pendant = null, preparer = null, echecPdf = null } = {}) {
  const x = selection(await a.relire(), exclus);
  const cles = x.partiel ? x.choisis.map((r) => r.cle) : null;
  const nomDe = (r) => r.nom || "?";
  const progres = [];
  const prep = await preparerLot({ cles, relire: a.relire, versionAJour: preparer || a.aImprimer, nomDe, progres: (i, n) => progres.push(`${i}/${n}`) });
  const docs = documentsDuLot({ mois: MOIS, slug: "excursions", devise: "EUR", ...prep });
  const demandes = new Map();
  const pdfs = await fabriquerDocuments({
    documents: [...docs.partenaires, docs.synthese],
    fabriquer: async (demande, nom) => {
      if (echecPdf && nom.includes(echecPdf)) throw new Error("toile refusée");
      demandes.set(`${nom}.pdf`, demande);
      return { nom: `${nom}.pdf`, blob: new Blob([construirePdf([{ jpeg: JPEG, largeur: 1123, hauteur: 794 }], { titre: nom })]) };
    },
  });
  if (pendant) await pendant();
  await verifierLot({ ...prep, relire: a.relire, nomDe });
  const octets = await archive(pdfs);
  return { prep, docs, demandes, progres, fichiers: lireZip(octets), octets };
}
const partenairesDe = (g) => g.fichiers.filter((f) => f.nom.startsWith("statement-"));
const estPdf = (f) => {
  const t = new TextDecoder("latin1").decode(f.octets);
  return t.startsWith("%PDF-1.4") && t.trimEnd().endsWith("%%EOF");
};

test("zip : relu par son index (CRC, tailles), noms accentués et thaïs, date, doublon refusé ; unzip -t l'accepte", () => {
  const entrees = [["relevé-été.pdf", new Uint8Array([1, 2, 3])], ["เรือหางยาว.pdf", "abc"], ["vide.txt", ""]];
  const o = construireZip(entrees, { date: new Date(2026, 11, 3, 14, 30, 8) });
  const lus = lireZip(o);
  assert.deepEqual(lus.map((f) => f.nom), entrees.map(([n]) => n));
  assert.equal(lus[0].date, ((2026 - 1980) << 9) | (12 << 5) | 3);
  assert.throws(() => construireZip([["A.pdf", "x"], ["a.pdf", "y"]]), /Nom en double/);
  assert.equal(lireZip(construireZip([])).length, 0);
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
  const fichier = path.join(dossier, "essai.zip");
  fs.writeFileSync(fichier, o);
  try {
    assert.match(execFileSync("unzip", ["-t", fichier]).toString(), /No errors detected/);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  } finally {
    fs.unlinkSync(fichier);
    fs.rmdirSync(dossier);
  }
});

test("noms de fichiers : accents, thaï avec ses voyelles, barre oblique, nom vide, doublons", () => {
  assert.equal(fichierSur("Plongée / Été"), "Plongee-Ete");
  assert.equal(fichierSur("เรือหางยาว"), "เรือหางยาว".normalize("NFKD"), "les voyelles et les tons thaïs restent");
  assert.equal(fichierSur("../.."), "partner");
  assert.equal(nomReleve(MOIS, "", 1), "statement-2026-11-no-name-v1");
  assert.deepEqual(nomsUniques(["a.pdf", "A.pdf", "a.pdf", "a-2.pdf"]), ["a.pdf", "A-2.pdf", "a-3.pdf", "a-2-2.pdf"]);
});

test("mois sans aucun relevé et sélection vide : rien ne sort", async () => {
  const vide = agence([]);
  await assert.rejects(geste(vide), /Aucun relevé pour ce mois/);
  const a = agence(["Example Boats"]);
  assert.equal(selection(await a.relire(), new Set(["p0"])).choisis.length, 0);
  await assert.rejects(preparerLot({ cles: [], relire: a.relire, versionAJour: a.aImprimer, nomDe: (r) => r.nom }), /Aucun relevé/);
  assert.equal(a.d.fiduciaire_releves.length, 0, "rien n'a été préparé");
});

for (const n of [1, 12]) {
  test(`${n} partenaire(s) : un PDF valide chacun, la synthèse en plus, la même demande que le PDF individuel`, async () => {
    const a = agence(Array.from({ length: n }, (_, i) => `Partner ${String(i).padStart(2, "0")}`));
    const g = await geste(a);
    assert.equal(partenairesDe(g).length, n);
    assert.equal(g.fichiers.length, n + 1);
    assert.ok(g.fichiers.every(estPdf));
    assert.equal(g.fichiers.at(-1).nom, "statements-2026-11-excursions-summary.pdf");
    assert.deepEqual(g.progres.at(-1), `${n}/${n}`);
    // Le PDF individuel : même version (l'écran relit, la version est prête), même demande, même nom.
    for (const releve of await a.relire()) {
      const d = documentPartenaire(MOIS, { releve, version: await a.aImprimer(releve) });
      assert.deepEqual(g.demandes.get(`${d.nom}.pdf`), d.demande);
    }
    assert.equal(g.demandes.get(g.fichiers.at(-1).nom).releves.length, 0, "la synthèse seule, sans les relevés");
    assert.equal(g.demandes.get(g.fichiers.at(-1).nom).synthese.releves.length, n);
    assert.equal(g.prep.partiel, false);
  });
}

test("sélection partielle : seuls les choisis, rien de préparé pour les autres, synthèse et classeur le disent", async () => {
  const a = agence(["Alpha", "Bravo", "Charlie"], (d) => d.reservations.push({ id: "sans", entite_id: "e1", dossier_id: "d1", partenaire_id: null, libelle: "No provider", date_service: "2026-11-15", montant_vente: 50, paye_sur_place: false, statut: "confirme" }));
  const g = await geste(a, { exclus: new Set(["p1"]) });
  assert.deepEqual(partenairesDe(g).map((f) => f.nom), ["statement-2026-11-Alpha-v1.pdf", "statement-2026-11-Charlie-v1.pdf"]);
  assert.deepEqual(a.d.fiduciaire_releves.map((v) => v.partenaire_cle).sort(), ["p0", "p2"]);
  assert.equal(g.fichiers.at(-1).nom, "statements-2026-11-excursions-summary-partial.pdf");
  const s = g.demandes.get(g.fichiers.at(-1).nom).synthese;
  assert.deepEqual(s.partiel, { choisis: 2, total: 3, sansNonInclus: 1 });
  assert.deepEqual(s.sansPartenaire, [], "aucun total partiel ne mêle les services sans prestataire");
  const f = feuillesDuMois({ releves: (await a.relire()).filter((r) => r.cle !== "p1" && r.cle), devise: "EUR", mois: MOIS, etat: () => "x", partiel: { choisis: 2, total: 3 } });
  assert.match(f[0].lignes.at(-1)[0], /selected partners only \(2 of 3\)/);
});

test("« Sans prestataire » : pas de PDF à son nom, mais dans la synthèse du mois entier", async () => {
  const a = agence(["Alpha"], (d) => d.reservations.push({ id: "sans", entite_id: "e1", dossier_id: "d1", partenaire_id: null, libelle: "No provider", date_service: "2026-11-15", montant_vente: 50, paye_sur_place: false, statut: "confirme" }));
  const g = await geste(a);
  assert.equal(partenairesDe(g).length, 1);
  assert.equal(g.demandes.get(g.fichiers.at(-1).nom).synthese.sansPartenaire.length, 1);
  assert.equal(g.prep.partiel, false);
});

test("envoyé sans changement : la version envoyée ressort ; modifié : une nouvelle ; préparé non envoyé : réutilisé", async () => {
  const a = agence(["Sent", "Changed", "Ready"]);
  const ids = [await a.preparer("p0"), await a.preparer("p1"), await a.preparer("p2")];
  envoyerRelevesLocal(a.d, a.ctx(), ids.slice(0, 2), "2026-12-02");
  a.d.reservations_nets[1].commission_recue = 999;
  const g = await geste(a);
  const par = new Map(g.prep.lot.map((x) => [x.releve.nom, x.version]));
  assert.equal(par.get("Sent").id, ids[0]);
  assert.deepEqual([par.get("Changed").version, par.get("Changed").contenu.lignes[0].commission_recue], [2, 999]);
  assert.equal(par.get("Ready").id, ids[2]);
  assert.equal(g.demandes.get("statement-2026-11-Changed-v2.pdf").releves[0].precedente.version, 1, "la révision cite la version envoyée");
  assert.equal(a.d.fiduciaire_releves.length, 4);
});

test("noms difficiles : accents, thaï, barre oblique, nom vide, deux noms qui se replient sur le même fichier", async () => {
  const a = agence(["Café Été", "เรือหางยาว", "A/B Tours", "A B Tours", ""]);
  const g = await geste(a);
  const noms = partenairesDe(g).map((f) => f.nom);
  assert.equal(noms.length, 5);
  assert.equal(new Set(noms.map((x) => x.toLowerCase())).size, 5);
  assert.ok(noms.includes("statement-2026-11-A-B-Tours-v1.pdf") && noms.includes("statement-2026-11-A-B-Tours-v1-2.pdf"), noms.join(", "));
  assert.ok(noms.includes("statement-2026-11-no-name-v1.pdf"));
  assert.ok(noms.includes("statement-2026-11-Cafe-Ete-v1.pdf"));
  // Chaque demande porte le bon partenaire, jamais celle du voisin au même nom de fichier.
  for (const x of g.prep.lot) assert.ok([...g.demandes.values()].some((d) => d.releves[0] && d.releves[0].version.id === x.version.id));
});

test("annulé avec argent, payé sur place, commission partielle, avoir : mêmes lignes que le PDF individuel", async () => {
  const a = agence(["Mix"], (d) => {
    d.reservations.push({ id: "annule", entite_id: "e1", dossier_id: "d1", partenaire_id: "p0", libelle: "Cancelled, net paid", date_service: "2026-11-11", montant_vente: 500, paye_sur_place: false, statut: "annule" });
    d.reservations.push({ id: "partiel", entite_id: "e1", dossier_id: "d1", partenaire_id: "p0", libelle: "Partial commission", date_service: "2026-11-12", montant_vente: 900, paye_sur_place: true, statut: "confirme" });
    d.reservations_nets.push({ reservation_id: "annule", net_prevu: 300, net_paye: 300, paye_le: "2026-11-05" });
    d.reservations_nets.push({ reservation_id: "partiel", commission_prevue: 90, commission_recue: 40, commission_recue_le: "2026-11-20" });
    const facture = (numero, type, montant, reservation_id) => ({ entite_id: "e1", reservation_id, destinataire_id: "p0", destinataire: { nom: "Mix" }, numero, type, date_facture: "2026-11-20", montant, devise: "EUR", cas: "sur_place", libelle: "x" });
    d.fiduciaire_factures.push(facture("COM-2026-001", "facture", 100, "r0"), facture("CN-2026-001", "avoir", -100, "r0"));
  });
  const g = await geste(a);
  const lignes = g.demandes.get("statement-2026-11-Mix-v1.pdf").releves[0].version.contenu.lignes;
  assert.deepEqual(lignes.map((l) => l.reservation_id).sort(), ["annule", "partiel", "r0"]);
  assert.deepEqual(lignes.find((l) => l.reservation_id === "r0").factures.map((f) => f.montant).sort((x, y) => x - y), [-100, 100]);
  const [releve] = await a.relire();
  assert.deepEqual(g.demandes.get("statement-2026-11-Mix-v1.pdf"), documentPartenaire(MOIS, { releve, version: await a.aImprimer(releve) }).demande);
});

test("une préparation échoue au milieu : aucun fichier, le partenaire est nommé, les versions faites resservent", async () => {
  const a = agence(["Alpha", "Bravo", "Charlie"]);
  let panne = true;
  const preparer = async (releve) => {
    if (panne && releve.nom === "Bravo") throw new Error("réseau coupé");
    return a.aImprimer(releve);
  };
  await assert.rejects(geste(a, { preparer }), /Relevé de Bravo : réseau coupé\. Aucun fichier n'est sorti/);
  assert.equal(a.d.fiduciaire_releves.length, 1);
  assert.equal(a.d.fiduciaire_releves[0].telecharge_le, null, "rien n'est noté téléchargé");
  const premiere = a.d.fiduciaire_releves[0].id;
  panne = false;
  const g = await geste(a, { preparer });
  assert.equal(g.prep.lot[0].version.id, premiere);
  assert.equal(a.d.fiduciaire_releves.length, 3);
});

test("un PDF qui échoue : aucune archive", async () => {
  await assert.rejects(geste(agence(["Alpha", "Bravo"]), { echecPdf: "Bravo" }), /toile refusée\. Aucun fichier n'est sorti/);
});

test("pendant la fabrication, un montant change ou un autre onglet réécrit le brouillon : rien ne sort", async () => {
  const a = agence(["Alpha", "Bravo"]);
  await assert.rejects(geste(a, { pendant: async () => (a.d.reservations_nets[1].commission_recue = 500) }), /chiffres de Bravo ont changé/);
  const b = agence(["Alpha"]);
  await assert.rejects(
    geste(b, {
      pendant: async () => {
        b.d.reservations_nets[0].commission_recue = 7;
        await b.preparer("p0");
      },
    }),
    /chiffres de Alpha ont changé/
  );
  // Une version figée entre-temps par un autre onglet, mêmes chiffres : la même, l'archive sort.
  const c = agence(["Alpha"]);
  const g = await geste(c, { pendant: async () => noterTelechargementLocal(c.d, c.ctx(), c.d.fiduciaire_releves[0].id) });
  assert.equal(partenairesDe(g).length, 1);
});

test("un partenaire choisi qui n'a plus rien : on le dit au lieu de sortir un lot différent", async () => {
  const a = agence(["Alpha", "Bravo"]);
  await assert.rejects(preparerLot({ cles: ["p9"], relire: a.relire, versionAJour: a.aImprimer, nomDe: (r) => r.nom }), /n'a plus rien/);
});

test("factures : un PDF par numéro, avoirs compris, mois dans le nom ou « selection » ; aucun fichier si une échoue", async () => {
  const factures = [{ numero: "COM-2026-012", date_facture: "2026-11-03" }, { numero: "CN-2026-001", date_facture: "2026-11-04" }];
  const fabriquer = async ([f]) => ({ nom: `${f.numero}.pdf`, blob: new Blob([construirePdf([{ jpeg: JPEG, largeur: 794, hauteur: 1123 }], { titre: f.numero })]) });
  const a = await archiveFactures({ factures, slug: "excursions", fabriquer });
  assert.equal(a.nom, "invoices-2026-11-excursions.zip");
  const lus = lireZip(a.octets);
  assert.deepEqual(lus.map((f) => f.nom), ["COM-2026-012.pdf", "CN-2026-001.pdf"]);
  assert.ok(lus.every(estPdf));
  assert.equal((await archiveFactures({ factures: [...factures, { numero: "COM-2026-013", date_facture: "2026-12-01" }], slug: "excursions", fabriquer })).nom, "invoices-selection-excursions.zip");
  await assert.rejects(archiveFactures({ factures, slug: "x", fabriquer: async () => { throw new Error("toile refusée"); } }), /COM-2026-012 : toile refusée\. Aucun fichier/);
});

test("la synthèse d'une sélection complète garde les services sans prestataire", () => {
  const releve = { versions: [] };
  const s = syntheseDe({ mois: MOIS, devise: "EUR", lot: [{ releve, version: { version: 1, contenu: { emetteur: { nom: "E" } } } }], partiel: false, total: 1, sansPartenaire: [{}] });
  assert.deepEqual([s.partiel, s.sansPartenaire.length], [null, 1]);
});

test("l'écran : les PDF individuel et groupé partagent la même demande, la case est hors du lien, le zip des factures se charge au clic", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /const d = documentPartenaire\(mois, \{ releve: frais, version: v \}\);/);
  assert.match(vue, /h\("div", \{ class: "rel-ligne" \}, caseDe\(r, i\), rangee\(r\)\)/);
  const fid = fs.readFileSync(new URL("../src/gestion/js/views/fiduciaire.mjs", import.meta.url), "utf8");
  assert.match(fid, /await import\("\.\.\/releves-lot\.mjs"\)/);
  assert.doesNotMatch(fid, /from "\.\.\/(releves-lot|zip-simple)\.mjs"/);
});

test("rien ne se perd pendant la fabrication : boutons d'envoi éteints, écran quitté non redessiné, un seul partage à la fois", () => {
  const fid = fs.readFileSync(new URL("../src/gestion/js/views/fiduciaire.mjs", import.meta.url), "utf8");
  assert.match(fid, /disabled: !etatEcran\.choisies\.size \|\| etatEcran\.occupe, onclick: marquerEnvoyees/);
  assert.match(fid, /if \(racine\.isConnected\) rendre\(\);/);
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /if \(!etatEcran\.pret \|\| etatEcran\.partage\) return;/);
});

test("démonstration : aucun relevé sans nom en novembre ni en octobre", async () => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  try {
    const { creer } = await import("../src/gestion/js/store-local.mjs");
    const s = creer();
    const db = await s.charger();
    const e = db.entites.find((x) => x.slug === "excursions");
    const ce = new Date().toISOString().slice(0, 7);
    for (const mois of [ce, "2026-11"]) {
      const releves = relevesDuMois(await s.releveLignes(e.id, mois), []);
      for (const r of releves.filter((x) => x.cle)) assert.ok(r.nom, `${mois} : relevé sans nom (${r.cle})`);
    }
  } finally {
    delete globalThis.localStorage;
  }
});

test("un partenaire nommé sur une seule ligne n'est pas muet pour une ancienne facture sans destinataire", () => {
  const base = { cle: "p1", reservation_id: "r1", origine: "supprime", factures: [], partenaire: "" };
  assert.equal(relevesDuMois([base, { ...base, reservation_id: "r2", partenaire: "Example Boats" }], [])[0].nom, "Example Boats");
});

// ---- Mise en page condensée : règles de coupe (demande d'Anaïs du 03.12.2026) ---------------------------------------
// Une page factice de hauteur fixe : chaque élément a une hauteur, les règles sont celles de enchainer().
function pagesFactices(capacite, depart = null) {
  const pages = [depart ? [{ nom: "synthese", type: "synthese", h: depart }] : []];
  const courante = () => pages[pages.length - 1];
  return {
    pages,
    poser: (x) => courante().push(x),
    deborde: () => courante().reduce((s, x) => s + x.h, 0) > capacite,
    vide: () => courante().every((x) => x.rappel),
    nouvelle: () => pages.push([]),
    marque: () => courante().length,
    revenir: (n) => (courante().length = n),
  };
}
const bloc = (nom, n) => {
  const x = (type, h = 1) => ({ nom, type, h });
  return { groupes: groupesDe([x("tete")], Array.from({ length: n }, (_, i) => x(`ligne${i}`)), [x("total")]), rappel: () => ({ nom, type: "rappel", h: 1, rappel: true }) };
};

test("condensé : les pages se remplissent, et chaque coupe laisse deux services de chaque côté avec le total", () => {
  for (const capacite of [7, 9, 10, 13]) {
    const p = pagesFactices(capacite);
    const tailles = [1, 4, 9, 2, 40, 5, 3];
    enchainer(tailles.map((n, i) => bloc(`P${i}`, n)), p);
    assert.ok(p.pages.every((page) => page.reduce((s, x) => s + x.h, 0) <= capacite), "aucune page ne déborde");
    tailles.forEach((n, i) => {
      const morceaux = p.pages.map((page) => page.filter((x) => x.nom === `P${i}`)).filter((m) => m.length);
      const services = morceaux.map((m) => m.filter((x) => x.type.startsWith("ligne")).length);
      assert.equal(services.reduce((a, b) => a + b, 0), n, `P${i} : aucune ligne perdue ni doublée`);
      if (morceaux.length > 1) assert.ok(services.every((k) => k >= 2), `P${i} (capacité ${capacite}) : ${services}`);
      assert.ok(morceaux.at(-1).some((x) => x.type === "total") && morceaux.at(-1).some((x) => x.type.startsWith("ligne")), "le total ne part jamais seul");
      morceaux.slice(1).forEach((m) => assert.equal(m[0].type, "rappel", "la suite dit de qui sont les lignes"));
      assert.equal(morceaux[0][0].type, "tete");
    });
  }
});

test("condensé : les relevés commencent sous la synthèse s'il reste de la place, sinon page neuve sans rappel", () => {
  const p = pagesFactices(10, 5);
  enchainer([bloc("A", 1)], p);
  assert.equal(p.pages.length, 1);
  const q = pagesFactices(10, 9);
  enchainer([bloc("A", 1)], q);
  assert.deepEqual(q.pages.map((page) => page.map((x) => x.type)), [["synthese"], ["tete", "ligne0", "total"]]);
});

test("condensé : les groupes d'un partenaire", () => {
  assert.deepEqual(groupesDe(["t", "vide"], [], ["tot"]), [["t", "vide", "tot"]]);
  assert.deepEqual(groupesDe(["t"], [1, 2, 3], ["tot"]), [["t", 1, 2, 3, "tot"]], "trois services : jamais coupés");
  assert.deepEqual(groupesDe(["t"], [1, 2, 3, 4, 5], ["tot"]), [["t", 1, 2], [3], [4, 5, "tot"]]);
});

test("« Tout créer » : une ligne refusée n'arrête pas les autres et se nomme", async () => {
  const vues = [];
  const r = await emettreToutes([{ libelle: "A" }, { libelle: "B" }, { libelle: "C" }], async (l) => {
    vues.push(l.libelle);
    if (l.libelle === "B") throw new Error("date dans le futur");
  });
  assert.deepEqual([vues, r.creees, r.refusees.map((x) => [x.ligne.libelle, x.erreur])], [["A", "B", "C"], 2, [["B", "date dans le futur"]]]);
});

test("condensé : réglage par appareil, condensé par défaut, et l'archive garde un relevé par fichier", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /localStorage\.getItem\(CLE_MISE_EN_PAGE\) !== "separe"/);
  assert.match(vue, /fabriquerPdfReleves\(\{ synthese, releves: synthese\.releves, condense \}/);
  const releve = { versions: [] };
  const d = documentPartenaire(MOIS, { releve: { ...releve, nom: "A" }, version: { version: 1 } });
  assert.deepEqual(Object.keys(d.demande), ["releves"], "ni condense ni synthèse");
});

// ---- Relecture de la PR 468 (03.12.2026) ------------------------------------------------------------------------------
const sansPrestataire = (d) => d.reservations.push({ id: "sans", entite_id: "e1", dossier_id: "d1", partenaire_id: null, libelle: "No provider", date_service: "2026-11-15", montant_vente: 50, paye_sur_place: false, statut: "confirme" });

test("R468-01 : un partenaire apparu pendant la fabrication d'un mois entier arrête la sortie et se nomme", async () => {
  const a = agence(["Alpha", "Bravo"]);
  await assert.rejects(
    geste(a, {
      pendant: async () => {
        a.d.partenaires.push({ id: "p9", entite_id: "e1", nom: "Newcomer", contact: {} });
        a.d.reservations.push({ id: "r9", entite_id: "e1", dossier_id: "d1", partenaire_id: "p9", libelle: "New", date_service: "2026-11-20", montant_vente: 10, paye_sur_place: true, statut: "confirme" });
      },
    }),
    /Un partenaire est apparu pendant la préparation : Newcomer/
  );
});

test("R468-01 : un service sans prestataire modifié ou ajouté pendant la fabrication arrête la sortie, sélection partielle comprise", async () => {
  for (const exclus of [new Set(), new Set(["p1"])]) {
    const a = agence(["Alpha", "Bravo"], (d) => {
      sansPrestataire(d);
      d.reservations_nets.push({ reservation_id: "sans", net_prevu: 100, net_paye: 100, paye_le: "2026-11-16" });
    });
    await assert.rejects(geste(a, { exclus, pendant: async () => (a.d.reservations_nets.at(-1).net_paye = 5000) }), /services sans prestataire ont changé/);
  }
});

test("R468-01 et R468-05 : le mois passe par « figer » (vérifier, noter, relire) et le classeur par la lecture vérifiée", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /await verifier\(\);\n\s*await noterTelecharges\(prep\.lot[^\n]*\n\s*return verifier\(\);/);
  assert.equal((vue.match(/await figer\(prep\)/g) || []).length, 2, "PDF du mois et archive");
  assert.match(vue, /releves: prep\.partiel \? lecture\.filter/);
});

test("R468-02 : un groupe plus haut qu'une page se pose élément par élément, chaque élément une fois et une seule", () => {
  const x = (type, h) => ({ type, h });
  const gros = { groupes: [[x("tete", 2), x("l1", 6), x("l2", 6), x("l3", 6), x("l4", 6), x("total", 2)]], rappel: () => ({ type: "rappel", h: 1, rappel: true }) };
  const p = pagesFactices(10);
  enchainer([gros], p);
  assert.ok(p.pages.every((page) => page.reduce((s, y) => s + y.h, 0) <= 10), "aucune page ne déborde");
  assert.deepEqual(p.pages.flat().filter((y) => !y.rappel).map((y) => y.type), ["tete", "l1", "l2", "l3", "l4", "total"]);
  assert.ok(p.pages.slice(1).every((page) => page[0].type === "rappel"));
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves-pdf.mjs", import.meta.url), "utf8");
  assert.match(vue, /if \(composees\.some\(deborde\)\) throw new Error/);
});

test("R468-03 : une version copiée sans nom s'imprime avec le nom de l'écran, sans toucher à la version", () => {
  const version = { version: 1, contenu: { partenaire: { nom: "", adresse: "" }, lignes: [] } };
  const d = documentPartenaire(MOIS, { releve: { nom: "Named Partner", adresse: "1 Road", versions: [] }, version });
  assert.deepEqual(d.demande.releves[0].version.contenu.partenaire, { nom: "Named Partner", adresse: "1 Road" });
  assert.equal(d.nom, "statement-2026-11-Named-Partner-v1");
  assert.equal(version.contenu.partenaire.nom, "", "la version n'est pas modifiée");
});

// ---- Relecture de b187e57b --------------------------------------------------------------------------------------------
test("R468-15 : une réponse perdue se vérifie en relisant la base avant d'annoncer « non facturé »", async () => {
  const base = [{ id: "ancienne", type: "facture", reservation_id: "r-c" }];
  const lignes = ["r-a", "r-b", "r-c"].map((id) => ({ reservation_id: id, libelle: id }));
  const emettre = async (l) => {
    if (l.reservation_id === "r-a") base.push({ id: "neuve", type: "facture", reservation_id: "r-a" });
    throw new Error(l.reservation_id === "r-a" ? "réponse perdue" : "refusé");
  };
  const r = await emettreToutes(lignes, emettre, { avant: base.slice(), relire: async () => base });
  assert.deepEqual([r.creees, r.refusees.map((x) => x.ligne.reservation_id), r.verifie], [1, ["r-b", "r-c"], true], "une ancienne facture du service ne compte pas");
  const sans = await emettreToutes(lignes, emettre, { relire: async () => { throw new Error("hors ligne"); } });
  assert.deepEqual([sans.refusees.length, sans.verifie], [3, false]);
});

test("R468-13 et R468-16 : la vente annulée se dit hors du total, et les boutons se rallument même si la relecture échoue", () => {
  assert.deepEqual(notesLigne(calculerLigne({ origine: "service", annule: true, vente: 100, factures: [] }))[0], "Cancelled, sale not in the total");
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/releves.mjs", import.meta.url), "utf8");
  assert.match(vue, /enCours\.then\(async \(\) => \{[\s\S]*?try \{[\s\S]*?\} finally \{\s*etatEcran\.occupe = false;/);
});
