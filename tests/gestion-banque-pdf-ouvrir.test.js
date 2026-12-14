// Banque : un relevé PDF protégé par mot de passe (14.12.2026). L'API ne lit pas un PDF verrouillé : la fonction l'ouvre avec le mot de passe
// du compte avant la lecture. Fichiers d'essai inventés, verrouillés par pypdf (un autre outil que celui qui les ouvre) :
// mot de passe « secret123 » ; proprio-seul.pdf n'a qu'un mot de passe de droits, il s'ouvre sans rien.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const MOD = () => import("../supabase/functions/banque/pdf-ouvrir.js");
const INDEX = fs.readFileSync(require.resolve("../supabase/functions/banque/index.ts"), "utf8");
const fichier = (nom) => new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures/banque-pdf", `${nom}.pdf`)));
const VERROUS = ["RC4-40", "RC4-128", "AES-128", "AES-256", "AES-256-R5"];

// Les textes des pages, relus par zlib : la preuve que les flux sont bien déchiffrés, et pas seulement l'étiquette « chiffré » retirée.
function textes(octets) {
  const b = Buffer.from(octets);
  let sortie = "";
  for (let i = b.indexOf("stream"); i >= 0; i = b.indexOf("stream", i + 6)) {
    if (b.subarray(i - 3, i).toString() === "end") continue;
    let debut = i + 6;
    if (b[debut] === 13) debut++;
    if (b[debut] === 10) debut++;
    const fin = b.indexOf("endstream", debut);
    try {
      sortie += zlib.inflateSync(b.subarray(debut, fin), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString("latin1");
    } catch {
      sortie += b.subarray(debut, fin).toString("latin1");
    }
  }
  return sortie;
}

test("chaque verrou PDF s'ouvre avec le mot de passe : plus de chiffrement, mêmes pages, texte lisible", async () => {
  const { ouvrirPdf } = await MOD();
  for (const nom of VERROUS) {
    const ferme = fichier(nom);
    assert.doesNotMatch(textes(ferme), /BEGINNING BALANCE/, `${nom} : le fichier d'essai doit être verrouillé`);
    const ouvert = await ouvrirPdf(ferme, "secret123");
    assert.equal(Buffer.from(ouvert).includes("/Encrypt"), false, nom);
    assert.match(textes(ouvert), /BEGINNING BALANCE 1,000\.00[\s\S]*ENDING BALANCE 2,500\.50/, nom);
  }
});

test("mauvais mot de passe, ou aucun : le même refus que pour l'export Excel", async () => {
  const { ouvrirPdf } = await MOD();
  for (const nom of VERROUS) {
    await assert.rejects(ouvrirPdf(fichier(nom), "faux"), (e) => e.code === "mot_de_passe", nom);
    await assert.rejects(ouvrirPdf(fichier(nom), undefined), (e) => e.code === "mot_de_passe_manquant", nom);
  }
});

test("seuls les droits sont verrouillés : le PDF s'ouvre sans mot de passe, ou malgré un mot de passe d'un autre fichier", async () => {
  const { ouvrirPdf } = await MOD();
  for (const mdp of [undefined, "secret123"]) assert.match(textes(await ouvrirPdf(fichier("proprio-seul"), mdp)), /ENDING BALANCE/);
});

test("un PDF sans verrou part tel quel, octet pour octet", async () => {
  const { ouvrirPdf } = await MOD();
  const clair = fichier("clair");
  assert.equal(await ouvrirPdf(clair, "secret123"), clair);
  assert.equal(await ouvrirPdf(clair, undefined), clair);
});

test("un PDF verrouillé abîmé est refusé sans planter", async () => {
  const { ouvrirPdf } = await MOD();
  await assert.rejects(ouvrirPdf(new TextEncoder().encode("%PDF-1.7\ntrailer << /Encrypt 9 0 R >>\n"), "secret123"), (e) => /^pdf_protege$|^mot_de_passe/.test(e.code));
});

test("base64 d'un gros fichier : identique à celui de Node", async () => {
  const { versBase64 } = await MOD();
  const octets = new Uint8Array(300_001).map((_, i) => (i * 31) % 256);
  assert.equal(versBase64(octets), Buffer.from(octets).toString("base64"));
});

test("la fonction ouvre le PDF avant de réserver le quota, et c'est la copie ouverte qui part à la lecture", () => {
  const branche = INDEX.slice(INDEX.indexOf("if (estPdf)"), INDEX.indexOf('source = "pdf"'));
  assert.ok(branche.indexOf("await ouvrirPdf(octets") >= 0);
  assert.ok(branche.indexOf("await ouvrirPdf(octets") < branche.indexOf("await controlerBudget()"), "un mot de passe refusé ne doit rien réserver");
  assert.match(branche, /parametresPdf\(ouvert === octets \? demande\.fichier : versBase64\(ouvert\), MODELE\)/);
});
