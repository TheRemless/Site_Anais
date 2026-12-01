// Relecture de la PR 395 (R395-01, R395-02) : un devis ou une facture envoyé garde son QR pour toujours.
// Le document fige la valeur enregistrée de l'image (« assets/qr-wise.png », data:), jamais une adresse affichée ni signée ; l'adresse se
// calcule à chaque affichage (écran, impression et image PNG passent tous par paiementDuDocument, document.mjs). Un ancien chemin
// « assets/… » reste servi depuis /images/gestion-reprise/ pour toujours : c'est la correspondance des anciens chemins.
// Matrice : document envoyé avant la mise en ligne ou dans chacun des états, rouvert à J+8 et J+400 (horloge simulée).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resoudreImages, noterAdresses, oublierAdresses, cheminsASigner, cheminsStockage, REPLI_ANCIENS } from "../src/gestion/js/images-entreprise.mjs";
import { patchEnvoi, paiementDuDocument, reglagesChanges, figerReglages } from "../src/gestion/js/documents-calc.mjs";
import { reglagesFiduciaire } from "../src/gestion/js/fiduciaire-calc.mjs";
import { completerReglages } from "../src/gestion/js/defauts.mjs";
import { repriseZwald } from "../src/gestion/js/demo-anais.mjs";

const E = "11111111-2222-4333-8444-555555555555";
const JOUR = 86400e3;
const T0 = Date.parse("2026-12-01T09:00:00Z");
// Réglages enregistrés de ZTP : avant la 171 (le champ seul), après la 171 (le champ et sa référence Storage).
const sans171 = () => ({ fonctionnement: "sur_mesure", apparence: { logo: "assets/logo.png", qr_image: "assets/qr-wise.png" }, paiement: { texte: "IBAN fictif" } });
const avec171 = () => ({ ...repriseZwald(sans171()), images_stockage: { "apparence.logo": `${E}/logo.png`, "apparence.qr_image": `${E}/qr-wise.png` } });
// Une session de l'écran du lot : signe ce qui doit l'être (fichiers téléversés seulement), puis résout les réglages.
function session(brut, { televerse, maintenant }) {
  const aSigner = cheminsASigner(cheminsStockage(brut), maintenant);
  if (televerse && aSigner.length) noterAdresses(Object.fromEntries(aSigner.map((c) => [c, `https://stockage.test/sign/${c}?t=${maintenant}`])), maintenant);
  return resoudreImages(completerReglages(structuredClone(brut)));
}
const ETATS = {
  "B : nouvel écran sans 171": { brut: sans171, televerse: false },
  "C : nouvel écran avec 171, fichiers absents": { brut: avec171, televerse: false },
  "D : tout en place": { brut: avec171, televerse: true },
};
// Ce que master fige (documents-calc.mjs de master : mode.qr_image des réglages complétés, sans résolution).
// Les réglages complétés de master pour ZTP sont ceux de la reprise (instantané identique) ; master les figeait sans résolution.
const docMaster = () => {
  const contenu = { paiement: "qr", lignes: [], devise: "CHF" };
  contenu.fige = figerReglages(completerReglages(repriseZwald(sans171())), contenu);
  assert.equal(contenu.fige.paiement.qr_image, "assets/qr-wise.png");
  return { type: "devis", envoye_le: "2026-11-20", contenu };
};
const servi = (adresse) => {
  if (adresse.startsWith("https://stockage.test/sign/")) return true;
  return adresse.startsWith(REPLI_ANCIENS) && fs.existsSync(new URL(`../src${adresse}`, import.meta.url));
};

for (const [nom, { brut, televerse }] of Object.entries(ETATS)) {
  for (const [quand, doc] of [["envoyé avant la mise en ligne", () => docMaster()], ["envoyé dans cet état", () => null]]) {
    test(`${nom}, document ${quand} : QR et logo servis à J, J+8, J+400, sans alerte ni écriture`, () => {
      oublierAdresses();
      let d = doc();
      if (!d) {
        const ecran = session(brut(), { televerse, maintenant: T0 });
        const p = patchEnvoi({ type: "devis", contenu: { paiement: "qr", lignes: [] } }, ecran, { date: "2026-12-01" });
        d = { type: "devis", envoye_le: p.envoye_le, contenu: p.contenu };
        assert.equal(d.contenu.fige.paiement.qr_image, "assets/qr-wise.png", "valeur enregistrée figée");
        assert.ok(!/stockage\.test|gestion-reprise/.test(JSON.stringify(d.contenu)), "ni adresse signée ni repli en base");
      }
      for (const jours of [0, 8, 400]) {
        // Nouvelle session à chaque réouverture (une adresse signée de la veille est oubliée au rechargement).
        if (jours) oublierAdresses();
        const avant = structuredClone(d);
        const ecran = session(brut(), { televerse, maintenant: T0 + jours * JOUR });
        const qr = paiementDuDocument(ecran, d.contenu).qr_image;
        assert.ok(servi(qr), `J+${jours} : QR servi (${qr})`);
        assert.ok(servi(ecran.apparence.logo), `J+${jours} : logo servi (${ecran.apparence.logo})`);
        if (televerse) assert.match(qr, new RegExp(`t=${T0 + jours * JOUR}$`), `J+${jours} : adresse signée du jour`);
        assert.equal(reglagesChanges(ecran, d.contenu), false, `J+${jours} : aucune alerte « réglages changés »`);
        assert.deepEqual(d, avant, `J+${jours} : l'ouverture n'écrit rien`);
      }
      oublierAdresses();
    });
  }
}

test("même session longue : l'adresse signée se renouvelle avant d'expirer, le QR d'un document reste servi à J+8", () => {
  oublierAdresses();
  let ecran = session(avec171(), { televerse: true, maintenant: T0 });
  const d = docMaster();
  ecran = session(avec171(), { televerse: true, maintenant: T0 + 8 * JOUR });
  assert.match(paiementDuDocument(ecran, d.contenu).qr_image, new RegExp(`t=${T0 + 8 * JOUR}$`));
  oublierAdresses();
});

test("QR changé dans Réglages après l'envoi : l'ancien document garde l'ancien QR (servi) et annonce le changement", () => {
  oublierAdresses();
  const brut = { ...avec171(), apparence: { logo: "assets/logo.png", qr_image: "data:image/png;base64,NOUVEAU" }, images_stockage: { "apparence.logo": `${E}/logo.png` } };
  const ecran = session(brut, { televerse: true, maintenant: T0 + 400 * JOUR });
  const d = docMaster();
  assert.equal(paiementDuDocument(ecran, d.contenu).qr_image, `${REPLI_ANCIENS}qr-wise.png`);
  assert.equal(reglagesChanges(ecran, d.contenu), true);
  oublierAdresses();
});

test("facture fiduciaire figée par la migration 36 avec « assets/qr-wise.png » : QR servi dans chaque état", () => {
  for (const { brut, televerse } of Object.values(ETATS)) {
    oublierAdresses();
    const ecran = session(brut(), { televerse, maintenant: T0 });
    const r = reglagesFiduciaire(ecran, { emetteur: { paiement: { qr_image: "assets/qr-wise.png", texte: "IBAN fictif" } } });
    assert.ok(servi(r.apparence.qr_image), r.apparence.qr_image);
  }
  oublierAdresses();
});

test("les anciens fichiers restent servis à /images/gestion-reprise/ pour toujours : aucun document figé ne les perd", () => {
  for (const f of ["logo.png", "title.png", "qr-wise.png", "devis.png", "facture.png", "logo-secret.png", "secret-bandeau.webp", "logo-vip-taxi.webp", "taxi-bandeau.webp"])
    assert.ok(fs.existsSync(new URL(`../src/images/gestion-reprise/${f}`, import.meta.url)), f);
});
