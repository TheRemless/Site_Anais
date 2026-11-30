// Lot L3 (29.11.2026) : defauts.mjs sans rien de Zwald, démo d'Anaïs dans demo-anais.mjs, reprise des valeurs de Zwald (migration 171).
// L'instantané tests/instantanes/zwald-reglages-l3.json garde les réglages complétés de ZTP, Secret et Taxi d'avant le lot : avec la reprise,
// ils restent identiques (seules s'ajoutent les clés nouvelles, aux valeurs de la reprise).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { completerReglages, reglagesNeutre, MESSAGES_DEFAUT, conditionsDocument } from "../src/gestion/js/defauts.mjs";
import { repriseZwald, completerZwald, REPRISE_ZWALD, TRADUCTIONS_ZTP, COND_QR, COND_QR_EN } from "../src/gestion/js/demo-anais.mjs";

const INSTANTANE = JSON.parse(fs.readFileSync(new URL("./instantanes/zwald-reglages-l3.json", import.meta.url)));
const NOUVELLES = ["options", "paiement_chauffeur", "bandeau_site", "facture_locale", "exemples"];
const sansNouvelles = (o) => {
  const c = structuredClone(o);
  for (const k of NOUVELLES) delete c[k];
  if (c.dossier) delete c.dossier.moyens_attente;
  // R394-07 (lot L7) : le défaut vide du WhatsApp de la responsable s'appelle whatsapp_responsable ; une valeur écrite garde son ancienne clé.
  if (c.voucher && "whatsapp_responsable" in c.voucher) {
    if (!("whatsapp_anais" in c.voucher)) c.voucher.whatsapp_anais = c.voucher.whatsapp_responsable;
    delete c.voucher.whatsapp_responsable;
  }
  if (c.textes) c.textes.variantes = c.textes.variantes.map(({ traduction_depart, ...v }) => v);
  return c;
};

test("réglages complétés de ZTP, Secret et Taxi identiques avec la reprise, pour chaque façon de travailler et des réglages partiels", () => {
  for (const [slug, brut] of Object.entries(INSTANTANE.brut)) {
    assert.deepEqual(sansNouvelles(completerZwald(brut)), INSTANTANE.complete[slug], slug);
    const apres = completerZwald(brut);
    for (const k of NOUVELLES) assert.deepEqual(apres[k], typeof REPRISE_ZWALD[k] === "string" ? REPRISE_ZWALD[k] : { ...reglagesNeutre("fr")[k], ...REPRISE_ZWALD[k] }, `${slug} : ${k} vient de la reprise`);
    assert.deepEqual(apres.dossier.moyens_attente, REPRISE_ZWALD.dossier.moyens_attente);
  }
});

test("ce que la reprise garde : sans elle, une entreprise de mêmes réglages perd taux, devises, couleurs et règles de Zwald", () => {
  const r = completerReglages({});
  assert.deepEqual(r.taux, { eur: null, thb: null });
  assert.deepEqual(r.listes.devises, ["EUR", "USD"]);
  assert.equal(r.apparence.couleur, "#2f4858");
  assert.equal(r.options.thai, false);
  assert.deepEqual(r.paiement_chauffeur, { avance: "", frais_pct: null });
  assert.ok(!r.messages.some((m) => m.langue === "th"), "aucun message thaï");
  const z = completerZwald({});
  assert.deepEqual(z.taux, { eur: 1.058, thb: 40.54 });
  assert.equal(z.messages.length, MESSAGES_DEFAUT.length, "Zwald garde les messages thaïs");
  assert.equal(repriseZwald({ taux: { eur: 2 } }).taux.eur, 2, "une valeur écrite n'est jamais remplacée");
  assert.equal(repriseZwald({ taux: { eur: 2 } }).taux.thb, 40.54, "seule la clé absente est écrite");
});

test("organisation en français ou en anglais : libellés, civilités et messages de sa langue, voucher en anglais (R395-05)", () => {
  const fr = completerReglages({}, { langue: "fr" });
  const en = completerReglages({}, { langue: "en" });
  assert.equal(fr.libelles.devis, "DEVIS");
  assert.equal(en.libelles.devis, "QUOTE");
  assert.deepEqual(fr.listes.civilites, ["Madame", "Monsieur", "Mademoiselle"]);
  assert.deepEqual(en.listes.civilites, ["Mrs", "Mr", "Ms"]);
  // Le voucher est imprimé en anglais : ses phrases aussi, pour une organisation française comme anglaise, dans chaque modèle métier.
  for (const r of [fr, en, completerReglages({ fonctionnement: "excursions" }, { langue: "fr" }), completerReglages({ fonctionnement: "taxi" }, { langue: "fr" })])
    for (const k of ["merci", "merci_transfert", "note_transfert"]) assert.match(r.voucher[k], /^(Thank you for booking|Your driver)/, k);
  assert.deepEqual(fr.voucher, en.voucher);
  assert.equal(fr.dossier.libelle_pays, "Pays");
  assert.equal(en.dossier.libelle_pays, "Destination");
  assert.ok(en.messages.every((m) => m.langue === "en"));
  assert.ok(fr.messages.some((m) => m.langue === "fr") && !fr.messages.some((m) => m.langue === "th"));
  assert.deepEqual(completerReglages({}), fr, "sans langue : le français, comme avant le lot");
});

test("conditions de ZTP : la traduction de départ vient de la variante (reprise), plus du code", () => {
  const cloture = "Merci pour votre confiance !\nJe reste à votre disposition pour toute question ou demande supplémentaire.\nCordialement,";
  const ztp = repriseZwald({ textes: { variantes: [{ id: "qr", nom: "QR", corps: COND_QR, cloture }] } });
  assert.deepEqual(ztp.textes.variantes[0].traduction_depart, TRADUCTIONS_ZTP.qr);
  assert.equal(conditionsDocument(ztp, { variante: "qr" }, true).corps, COND_QR_EN);
  const deja = repriseZwald({ textes: { variantes: [{ id: "qr", corps: COND_QR, corps_en: "Mine" }] } });
  assert.equal(deja.textes.variantes[0].traduction_depart, undefined, "une version anglaise écrite n'est pas doublée");
});

test("defauts.mjs ne contient aucun nom, lieu ni règle de Zwald, et ne charge pas la démo", () => {
  const src = fs.readFileSync(new URL("../src/gestion/js/defauts.mjs", import.meta.url), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  for (const mot of [/Zwald/, /Anaïs/, /Jérémy/, /\bZTP\b/, /Lanta/, /Krabi/, /Mook/, /Nani/, /Mr\. Brown/, /\bCHF\b/, /\bTHB\b/, /3 ?%/, /demo-stats/, /assets\//]) assert.ok(!mot.test(src), String(mot));
});

test("bandeau du site : « Information » proposé d'office, « Mer et météo » seulement par réglage (Zwald)", async () => {
  const { bandeauDepart } = await import("../src/gestion/js/bandeau-calc.mjs");
  assert.equal(bandeauDepart(completerReglages({ fonctionnement: "excursions" })).type, "info");
  assert.deepEqual(bandeauDepart(completerZwald({ fonctionnement: "excursions" })), { type: "sea", modele: "sea-today" });
  assert.equal(bandeauDepart({ bandeau_site: { modele: "inconnu", type: "inconnu" } }).type, "info");
});

test("R395-09 : les traductions du lot L3 chargées en production ne portent pas « demo » dans leur nom", async () => {
  const fs = await import("node:fs");
  assert.ok(!fs.existsSync(new URL("../src/gestion/js/i18n-en-demo.mjs", import.meta.url)));
  const { EN_NEUTRE_L3 } = await import("../src/gestion/js/i18n-en-neutre-l3.mjs");
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  for (const k of Object.keys(EN_NEUTRE_L3)) assert.ok(k in EN, k);
});
