// tests/gestion-l7-documents.test.js : lot L7 (29.11.2026), documents, argent et lecture des demandes sans Zwald.
// Les réglages de documents (documents-reglages-calc.mjs), leur repli d'avant la migration 190, l'aperçu des réglages dans la langue des
// documents (MR-07), le contraste de l'apparence (AU-08) et les modèles d'une entreprise neuve en français ou en anglais (MR-06).
import { test } from "node:test";
import assert from "node:assert/strict";

const R = await import("../src/gestion/js/documents-reglages-calc.mjs");
const { exempleDocument } = await import("../src/gestion/js/documents-exemple-calc.mjs");
const { departModele, MODELES, langueModele } = await import("../src/gestion/js/modeles-metier.mjs");
const { conditionsDocument, LIBELLES_FR } = await import("../src/gestion/js/defauts.mjs");
const { textesVoucher, HISTORIQUE_190, DEFAUTS_TEXTES } = await import("../src/gestion/js/textes-voucher.mjs");

const ZWALD = { ztp: { fonctionnement: "sur_mesure" }, secret: { fonctionnement: "excursions" }, taxi: { fonctionnement: "taxi" } };

test("repli d'avant la migration 190 : ce que le code déduisait du fonctionnement, sans slug", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ZWALD).map(([k, r]) => [k, [R.langueDocuments(r), R.civiliteImprimee(r), R.bookingDirect(r), R.pickupEnviron(r)]])), {
    ztp: ["fr", true, false, false],
    secret: ["en", false, true, true],
    taxi: ["en", false, true, false],
  });
  assert.equal(R.imageBookingDirect(ZWALD.secret), "assets/secret-lignes.png");
  assert.equal(R.avant190(ZWALD.secret), true);
  assert.equal(R.langueDocuments({}), "fr", "réglages sans fonctionnement : sur mesure, comme completerReglages");
});

test("réglages écrits : ils passent avant le repli, dans les deux sens", () => {
  const anglaise = { fonctionnement: "sur_mesure", documents: { langue: "en", civilite: false } };
  assert.equal(R.langueDocuments(anglaise), "en");
  assert.equal(R.civiliteImprimee(anglaise), false);
  const francaise = { fonctionnement: "excursions", documents: { langue: "fr", civilite: true }, voucher: { booking_direct: false, booking_image: "", pickup_environ: false } };
  assert.deepEqual([R.langueDocuments(francaise), R.civiliteImprimee(francaise), R.bookingDirect(francaise), R.imageBookingDirect(francaise), R.pickupEnviron(francaise)], ["fr", true, false, "", false]);
  assert.equal(R.langueDuDocument({ langue: "en" }, francaise), "en", "la langue choisie sur le document passe avant");
  assert.equal(R.pickupEnviron({ fonctionnement: "taxi", documents: {}, voucher: { pickup_environ: true } }), false, "jamais chez une entreprise de transferts");
});

test("WhatsApp de la personne responsable : l'ancienne clé d'abord tant que l'ancien écran l'écrit, la nouvelle sinon", () => {
  assert.equal(R.whatsappResponsable({ voucher: { whatsapp_anais: "+66 1", whatsapp_responsable: "+66 2" } }), "+66 1");
  assert.equal(R.whatsappResponsable({ voucher: { whatsapp_anais: "", whatsapp_responsable: "+66 2" } }), "+66 2");
  assert.equal(R.whatsappResponsable({}), "");
});

test("seuil de marge et devise : réglages, jamais une devise écrite dans le code", () => {
  assert.equal(R.seuilMarge({}), R.SEUIL_MARGE_DEFAUT);
  assert.equal(R.seuilMarge({ partenaires: { seuil_marge: 20 } }), 20);
  assert.equal(R.seuilMarge({ partenaires: { seuil_marge: "" } }), R.SEUIL_MARGE_DEFAUT);
  assert.equal(R.deviseDe("", "EUR", "USD"), "EUR");
  assert.equal(R.deviseDe(null, "", ""), "", "sans aucune devise : rien");
});

test("AU-08 : contraste WCAG, l'ancienne couleur claire des modèles sous 4,5, la nouvelle au-dessus", () => {
  assert.equal(R.rapportContraste("#ffffff", "#000000"), 21);
  assert.ok(R.rapportContraste("#8aa1b1", "#ffffff") < 2.8);
  assert.ok(R.rapportContraste("#5d7686", "#ffffff") >= 4.5);
  assert.deepEqual(R.contrastesFaibles({ couleur: "#2f4858", couleur_clair: "#8aa1b1" }).map((x) => x.cle), ["couleur_clair"]);
  assert.deepEqual(R.contrastesFaibles({ couleur: "#0b9999", couleur_clair: "#53b7b7" }).map((x) => x.cle), ["couleur", "couleur_clair"], "ZTP reçoit l'avertissement, rien n'est bloqué");
  assert.deepEqual(R.contrastesFaibles({ couleur: "pas une couleur" }), []);
});

test("MR-05 : couleurs de la Booking confirmation seulement si l'entreprise l'a choisi", () => {
  assert.equal(R.couleursBooking(ZWALD.taxi), null, "Zwald garde la feuille de style");
  assert.match(R.couleursBooking({ voucher: { booking_couleurs: "apparence" }, apparence: { couleur: "#123456", couleur_clair: "#abcdef" } }), /--vt-bleu: #123456; --vt-cle: #123456; --vt-or: #abcdef/);
  assert.match(R.couleursBooking({ voucher: { booking_couleurs: "apparence" }, apparence: { couleur: "rouge" } }), /--vt-bleu: #2f4858/, "une couleur illisible prend le défaut");
});

test("textes de booking : défauts neutres, textes d'avant pour une entreprise pas encore reprise", () => {
  for (const k of Object.keys(HISTORIQUE_190)) {
    assert.doesNotMatch(DEFAUTS_TEXTES[k], /Wise/);
    assert.equal(textesVoucher(ZWALD.taxi)(k), HISTORIQUE_190[k]);
    assert.equal(textesVoucher({ ...ZWALD.taxi, documents: { langue: "en" } })(k), DEFAUTS_TEXTES[k]);
  }
});

const MOTS_FR = /\b(Prénom|Nom|rue|Ville|comprenant|détail|Supplément|exemple|Madame|Monsieur|Merci|paiement|Paiement)\b/;
const MOTS_EN = /\b(First name|Last name|Street|City|including|detail|Sample|sample|Mrs|Mr|Thank|Payment)\b/;
test("MR-07 : le document d'exemple de l'aperçu suit la langue des documents, sa devise et sa numérotation", () => {
  for (const id of MODELES.map((m) => m.id)) {
    for (const langue of ["fr", "en"]) {
      const r = departModele(id, { nom: "Agence", devise: "EUR", langue }).reglages;
      const x = exempleDocument(r, { aujourdhui: "2026-11-30", sur_mesure: r.fonctionnement === "sur_mesure" });
      const texte = JSON.stringify([x.client, x.doc.contenu.lignes.map((l) => [l.libelle, l.intro, l.puces]), x.doc.contenu.bandeau]);
      assert.doesNotMatch(texte, langue === "en" ? MOTS_FR : MOTS_EN, `${id} ${langue} : ${texte}`);
      assert.equal(x.dossier.ref, "2026-0001", "numérotation en séquence des modèles");
      assert.equal(x.doc.contenu.devise, "EUR");
    }
  }
  // ZTP : son aperçu d'avant le lot (français, référence d'exemple, devis).
  const ztp = { fonctionnement: "sur_mesure", numerotation: { mode: "initiales" }, dossier: { modele_bandeau: "{PAYS} - {PERIODE}" }, listes: { pays: ["Thaïlande"], civilites: ["Madame"] }, textes: { variantes: [{ id: "qr" }] }, devise: "CHF" };
  const x = exempleDocument(ztp, { aujourdhui: "2026-11-30", sur_mesure: true });
  assert.deepEqual([x.type, x.dossier.ref, x.doc.contenu.bandeau, x.doc.contenu.langue, x.client.prenom, x.client.adresse], ["devis", "EXEMPLE-0001", "THAÏLANDE - DU 2 AU 12 DÉCEMBRE", "", "Prénom", "1 rue de l'Exemple\n00000 Ville"]);
});

test("MR-06 : l'alerte ne vient que quand un texte de la langue principale s'imprimerait sur un document anglais", () => {
  const ztp = { fonctionnement: "sur_mesure", textes: { variantes: [{ id: "perso1", corps: "Virement sous 10 jours.", cloture: "" }] } };
  assert.equal(R.conditionsSansAnglais(ztp, { variante: "perso1", langue: "en" }), true, "ZTP sans version anglaise : l'alerte reste");
  assert.equal(R.conditionsSansAnglais(ztp, { variante: "perso1", langue: "" }), false);
  assert.equal(R.conditionsSansAnglais({ ...ztp, documents: { langue: "en" } }, { variante: "perso1", langue: "en" }), false, "entreprise qui écrit en anglais");
  assert.equal(R.conditionsSansAnglais({ textes: { variantes: [{ id: "v", corps: "", cloture: "" }] } }, { variante: "v", langue: "en" }), false, "rien à imprimer");
});

test("MR-06 : une entreprise neuve a ses textes dans la langue de l'organisation, ses conditions ont leur version anglaise", () => {
  assert.equal(langueModele("fr"), "fr");
  assert.equal(langueModele("fr-CH"), "fr");
  assert.equal(langueModele("de"), "en");
  for (const m of MODELES) {
    const fr = departModele(m.id, { nom: "Agence Bleue", devise: "EUR", langue: "fr" }).reglages;
    const en = departModele(m.id, { nom: "Blue Agency", devise: "EUR", langue: "en" }).reglages;
    assert.equal(fr.documents.langue, "fr");
    assert.equal(en.documents.langue, "en");
    assert.equal(fr.libelles.facture, LIBELLES_FR.facture, `${m.id} : libellés français`);
    assert.equal(en.libelles.facture, "INVOICE", `${m.id} : libellés anglais`);
    assert.ok(fr.listes.civilites.every((c) => ["Madame", "Monsieur"].includes(c)));
    assert.ok(en.listes.civilites.every((c) => ["Mrs", "Mr", "Ms"].includes(c)));
    for (const r of [fr, en]) assert.equal(R.conditionsSansAnglais(r, { variante: "standard", langue: "en" }), false, `${m.id} : aucune alerte « s'imprime en français »`);
    assert.ok(fr.messages.filter((x) => x.pour === "client").every((x) => x.langue === "fr"), `${m.id} : messages aux clients en français`);
    assert.ok(en.messages.filter((x) => x.pour === "client").every((x) => x.langue === "en"), `${m.id} : messages aux clients en anglais`);
    assert.equal(R.couleursBooking(en) !== null, true, `${m.id} : Booking confirmation aux couleurs de l'entreprise`);
    assert.equal(R.bookingDirect(en), false);
    assert.equal(R.contrastesFaibles(en.apparence).length, 0, `${m.id} : couleurs de départ lisibles`);
  }
});

test("fiduciaire : disponible par réglage, quel que soit le modèle ; sans réglage, comme avant", async () => {
  const { reglagesFid } = await import("../src/gestion/js/fiduciaire-calc.mjs");
  assert.deepEqual(Object.values(ZWALD).map((r) => [R.fiduciaireDisponible(r), reglagesFid(r).actif]), [[false, false], [true, true], [true, false]]);
  assert.equal(R.fiduciaireDisponible({ fonctionnement: "sur_mesure", fiduciaire: { disponible: true } }), true, "une agence sur mesure l'allume");
  for (const m of MODELES) {
    const r = departModele(m.id, { nom: "A", langue: "fr" }).reglages;
    assert.deepEqual([R.fiduciaireDisponible(r), reglagesFid(r).actif], [false, false], `${m.id} : éteinte au départ`);
  }
});

test("GE-1, GE-2, GE-6 : le lieu de base vient du réglage, plus de Koh Lanta sous-entendu chez une autre agence", async () => {
  const D = await import("../src/gestion/js/demande-calc.mjs");
  const T = await import("../src/gestion/js/trajet-calc.mjs");
  const AJD = "2026-11-12";
  const CTX = { prestations: [{ id: "tx", libelle: "Koh Lanta → Phuket Airport", famille: "transfert", unite: "veh", prix_vente: 2500, actif: true }], trajets: [], nomPartenaire: () => "" };
  const t = "Bonjour, nous sommes 2 adultes. Un taxi vers l'aéroport de Phuket le 24 novembre à 9h.";
  const offre = () => ((D.decouperServices(t, D.lireMessage(t, AJD), CTX, AJD)[0] || {}).offres || [])[0];
  D.reglerLieuBase("Koh Lanta (Thaïlande)");
  assert.equal((offre() || {}).id, "tx", "chez Zwald (lieu « Koh Lanta ») : le départ de Lanta est sous-entendu, comme avant");
  D.reglerLieuBase("Lisbonne");
  assert.notEqual((offre() || {}).id, "tx", "une agence de Lisbonne ne sous-entend pas Koh Lanta");
  D.reglerLieuBase("");
  assert.notEqual((offre() || {}).id, "tx", "sans lieu réglé : aucun bout sous-entendu");
  // L'île de base : un tour autour d'elle est une course, une autre île un bateau.
  T.reglerIleBase("Ko Samui");
  assert.equal(T.indiceRetourDepart("private taxi around koh samui and back to the hotel"), "fort");
  assert.equal(T.indiceRetourDepart("private taxi around koh lanta and back to the hotel"), "", "chez une agence de Samui, Koh Lanta est une autre île");
  D.reglerLieuBase("Koh Lanta");
  assert.equal(T.indiceRetourDepart("private taxi around koh lanta and back to the hotel"), "fort");
});
