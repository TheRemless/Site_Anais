// Lot V0, « première facture » (audit du 02.12.2026) : pays et formats (V-04, V-15, V-16, M-15), numéro fiscal (V-02), clés et libellés
// (V-05), thaï (V-11), modèles en anglais et variante de facture (V-17, V-18), identité de l'application (M-17).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PAYS, devisesProposees, localeDuPays, propositionsDuPays, montantDuContexte, nombreDuContexte, dateDuContexte, jourMoisDuContexte, LOCALES_PROPOSEES, exempleDeFormat, thaiUtile, lineUtile } from "../src/gestion/js/pays.mjs";
import { PAYS as NUMEROS, contexteDe, formatNombre } from "../src/gestion/js/defauts-organisation.mjs";
import { codesPays, AUTRE_PAYS } from "../src/gestion/js/essai-calc.mjs";
import { departModele, MODELES } from "../src/gestion/js/modeles-metier.mjs";
import { completerReglages, mentionTva } from "../src/gestion/js/defauts.mjs";
import { numeroFiscalImprime } from "../src/gestion/js/documents-reglages-calc.mjs";
import { figerReglages, reglagesDuDocument, reglagesChanges } from "../src/gestion/js/documents-calc.mjs";
import { varianteFacture } from "../src/gestion/js/dossier-resume-calc.mjs";
import { rolePropose } from "../src/gestion/js/admin-calc.mjs";
import { identiteDe } from "../src/gestion/js/identite.mjs";
import { attendus } from "../scripts/gestion-produit.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const espace = (t) => t.replace(/ /g, " ");
const ecrit = (locale, n, d) => espace(montantDuContexte(n, d, contexteDe({ locale })));

test("V-16 : une seule table, chaque pays de la demande d'essai a son indicatif, sa devise proposée et un format que la base accepte", () => {
  assert.deepEqual(codesPays().filter((c) => c !== AUTRE_PAYS).sort(), Object.keys(PAYS).sort());
  assert.deepEqual(Object.keys(PAYS), Object.keys(NUMEROS), "aucune seconde liste à tenir");
  const devises = devisesProposees();
  for (const [code, p] of Object.entries(PAYS)) {
    assert.match(p.indicatif, /^\+[1-9]\d{0,3}$/, code);
    assert.ok(devises.includes(p.devise) && Intl.supportedValuesOf("currency").includes(p.devise), `${code} ${p.devise}`);
    assert.ok(p.locales.length, code);
    for (const l of p.locales) {
      assert.match(l, /^[a-z]{2,3}(-[A-Z]{2})?$/, "contrainte de la migration 157");
      assert.equal(contexteDe({ locale: l }).locale, l, `${l} est connue du navigateur`);
    }
  }
  for (const d of ["MAD", "AED", "MYR", "PHP", "BRL", "NZD"]) assert.ok(devises.includes(d), `${d} manquait`);
  assert.ok(devisesProposees("LKR").includes("LKR"), "une devise déjà enregistrée reste proposée");
});

test("V-15 : le pays propose l'indicatif, le format et la devise, dans la langue de l'organisation quand le pays l'écrit", () => {
  assert.deepEqual(propositionsDuPays("PT", "en"), { pays: "PT", indicatif: "+351", locale: "pt-PT", devise: "EUR" });
  assert.equal(localeDuPays("CA", "fr"), "fr-CA");
  assert.equal(localeDuPays("CA", "en"), "en-CA");
  assert.equal(localeDuPays("FR", "en"), "fr-FR", "en France, jamais la virgule des milliers");
  assert.deepEqual(propositionsDuPays(AUTRE_PAYS, "fr"), { pays: "", indicatif: "", locale: "en-GB", devise: "" });
});

test("V-04, M-15 : les montants et les dates suivent le pays", () => {
  assert.equal(ecrit("fr-FR", 3200, "EUR"), "3 200 €");
  assert.equal(ecrit("fr-FR", 18.5, "EUR"), "18,50 €");
  assert.equal(ecrit("pt-PT", 37, "EUR"), "37 €");
  assert.equal(ecrit("en-GB", 3200, "EUR"), "€3,200");
  assert.equal(ecrit("fr-FR", 130, "USD"), "130 USD", "un dollar garde son code");
  assert.equal(ecrit("fr-CH", 1234.5, "CHF"), "CHF 1'234.50");
  assert.equal(ecrit("fr-CH", 2700, "THB"), "THB 2'700");
  for (const l of LOCALES_PROPOSEES) for (const n of [0, -0, 1, 999, 1000.5, 1234567.891, -42.1, null, "", "abc", Infinity]) assert.equal(nombreDuContexte(n, contexteDe({ locale: l })), formatNombre(n, contexteDe({ locale: l })).replace(/\u202f/g, "\u00a0").replace(/(\d)\.(?=\d{3})/g, "$1\u00a0"), `${l} ${n} : la règle des fonctions, sans le point des milliers`);
  const date = (l) => dateDuContexte("2026-12-02", contexteDe({ locale: l }));
  assert.deepEqual([date("fr-FR"), date("fr-CH"), date("de-DE"), date("en-US")], ["02/12/2026", "02/12/2026", "02.12.2026", "12/02/2026"]);
  assert.equal(jourMoisDuContexte("2026-12-02", contexteDe({ locale: "fr-CH" })), "02/12");
  assert.equal(dateDuContexte(null, contexteDe({})), "");
  for (const l of LOCALES_PROPOSEES) assert.doesNotMatch(exempleDeFormat(l, "EUR"), / |25(69|70)|[฀-๿٠-٩]/, `${l} : ni espace fine, ni année bouddhique, ni chiffres d'un autre alphabet`);
});

// La table de vérité de R445-01 : pays × devise, un montant rond, un à décimales, un grand. La langue du document ne change pas l'écriture : elle est
// choisie pour se lire pareil en anglais et en français.
const ambigu = (t) => {
  const c = t.replace(/[^\d.,'\u00a0]/g, "").replace(/^\u00a0+|\u00a0+$/g, "");
  if (/\.\d{3}(?!\d)/.test(c)) return "un point sépare les milliers";
  if (/,\d{3}(?!\d)/.test(c) && !/\.\d{2}$/.test(c) && !SANS_DECIMALES.test(t)) return "une virgule de milliers sans centimes pour la dire";
  return "";
};
const SANS_DECIMALES = /JPY|VND|IDR|KHR/;

test("R445-01 : sur un document, aucun montant ambigu, dans les 30 pays, toutes les devises proposées, en anglais comme en français", () => {
  for (const [p, { devise }] of Object.entries(PAYS)) for (const langue of ["fr", "en"]) for (const d of new Set([devise, "EUR", "USD", "GBP", "CHF", "THB", "JPY"])) {
    const ctx = contexteDe({ locale: localeDuPays(p, langue) });
    for (const n of [3200, 3200.5, 12345, 1234567.89]) {
      const t = montantDuContexte(n, d, ctx, { centimes: true });
      assert.equal(ambigu(t), "", `${p} ${langue} ${d} : ${t}`);
      assert.equal(Number(t.replace(/[^\d.,]/g, "").replace(/[.,](?=\d{3}(?!\d))/g, "").replace(",", ".")), n, `${p} ${langue} ${d} : ${t} se relit`);
    }
  }
});

test("R445-01 : la table des formats, et Zwald lettre pour lettre comme avant", () => {
  const doc = (locale, n, d) => espace(montantDuContexte(n, d, contexteDe({ locale }), { centimes: true }));
  const TABLE = [
    ["fr-FR", "EUR", "3 200,00 €", "3 200,50 €"], ["fr-MA", "MAD", "3 200,00 MAD", "3 200,50 MAD"], ["pt-PT", "EUR", "3200,00 €", "3200,50 €"], ["de-DE", "EUR", "3 200,00 €", "3 200,50 €"],
    ["de-AT", "EUR", "€ 3 200,00", "€ 3 200,50"], ["nl-NL", "EUR", "€ 3 200,00", "€ 3 200,50"], ["el-GR", "EUR", "3 200,00 €", "3 200,50 €"], ["hr-HR", "EUR", "3 200,00 €", "3 200,50 €"],
    ["pt-BR", "BRL", "BRL 3 200,00", "BRL 3 200,50"], ["id-ID", "IDR", "IDR 3 200", "IDR 3 200,50"], ["vi-VN", "VND", "3 200 VND", "3 200,50 VND"],
    ["en-GB", "GBP", "£3,200.00", "£3,200.50"], ["en-US", "USD", "USD 3,200.00", "USD 3,200.50"], ["en-GB", "THB", "THB 3,200.00", "THB 3,200.50"],
    // Zwald : bahts, francs, euros. Ni centimes ajoutés, ni place changée.
    ["fr-CH", "THB", "THB 3'200", "THB 3'200.50"], ["fr-CH", "CHF", "CHF 3'200", "CHF 3'200.50"], ["fr-CH", "EUR", "EUR 3'200", "EUR 3'200.50"],
  ];
  for (const [l, d, rond, decimales] of TABLE) assert.deepEqual([doc(l, 3200, d), doc(l, 3200.5, d)], [rond, decimales], `${l} ${d}`);
  assert.equal(montantDuContexte(2500, "THB", contexteDe({ locale: "fr-CH" }), { apres: true, centimes: true }), "2'500 THB", "Booking confirmation");
  assert.equal(ecrit("fr-FR", 3200, "EUR"), "3 200 €", "un écran reste court");
});

test("V-11 : le thaï n'apparaît qu'en Thaïlande ou quand une personne travaille en thaï, avant et après la migration 237", () => {
  assert.equal(thaiUtile({ pays: "TH", profils: [{ langue: "fr" }] }), true);
  assert.equal(thaiUtile({ pays: "PT", profils: [{ langue: "en" }, { langue: null }] }), false, "avant la 237, aucun profil n'est en thaï");
  assert.equal(thaiUtile({ pays: "PT", profils: [{ langue: "en" }, { langue: "th" }] }), true);
  assert.equal(thaiUtile({ pays: "", profils: [null, undefined] }), false);
  assert.deepEqual([lineUtile({ pays: "TH" }), lineUtile({ pays: "JP" }), lineUtile({ pays: "PT", profils: [{ langue: "en" }] })], [true, true, false], "R445-07");
  // L'organisation d'avant la migration 157 (colonne pas lue) garde son comportement : la Thaïlande.
  assert.equal(thaiUtile({ pays: contexteDe({ id: "x" }).pays }), true);
});

test("V-02 : le numéro fiscal s'imprime chez une entreprise neuve, avec son intitulé, jamais sans l'accord d'une entreprise déjà là", () => {
  for (const m of MODELES) assert.equal(departModele(m.id, { langue: "fr" }).reglages.documents.numero_fiscal, true);
  const neuve = { documents: { numero_fiscal: true }, emetteur: { numero_fiscal: " PT501234567 " }, conditions: {}, apparence: {}, paiement: {} };
  assert.equal(numeroFiscalImprime(neuve, {}, false), "Numéro fiscal: PT501234567");
  assert.equal(numeroFiscalImprime(neuve, {}, true), "Tax number: PT501234567");
  assert.equal(numeroFiscalImprime({ ...neuve, emetteur: { numero_fiscal: "1", numero_fiscal_libelle: "NIF" } }, {}, true), "NIF: 1");
  assert.equal(numeroFiscalImprime({ ...neuve, emetteur: { numero_fiscal: "" } }, {}), "");
  // Une entreprise d'avant le lot : le numéro tapé pour les fiches de salaire n'arrive pas sur ses factures.
  for (const documents of [undefined, { langue: "en", civilite: false }]) assert.equal(numeroFiscalImprime({ ...neuve, documents }, {}), "");
});

test("V-02 : un document envoyé garde ce qui était imprimé ce jour-là", () => {
  const sans = completerReglages({ emetteur: { nom: "A", numero_fiscal: "123" }, documents: { langue: "fr" } });
  const contenu = { lignes: [], fige: figerReglages(sans, { lignes: [] }) };
  assert.equal("numero_fiscal" in contenu.fige.emetteur, false, "la copie figée d'une entreprise qui ne l'imprime pas ne change pas");
  const avec = completerReglages({ ...sans, documents: { langue: "fr", numero_fiscal: true } });
  assert.equal(numeroFiscalImprime(reglagesDuDocument(avec, contenu), contenu), "", "la case cochée après l'envoi ne redessine pas l'ancienne facture");
  const envoye = { lignes: [], fige: figerReglages(avec, { lignes: [] }) };
  const ensuite = completerReglages({ ...avec, emetteur: { ...avec.emetteur, numero_fiscal: "999" }, documents: { langue: "fr" } });
  assert.equal(numeroFiscalImprime(reglagesDuDocument(ensuite, envoye), envoye), "Numéro fiscal: 123");
  assert.equal(reglagesChanges(sans, contenu), false, "aucune alerte nouvelle sur les documents déjà envoyés");
});

test("V-05 : « Autre » est une clé, aucun libellé traduit ne sert de valeur ni de comparaison", () => {
  const s = lire("src/gestion/js/views/dossiers.mjs");
  assert.match(s, /h\("option", \{ value: AUTRE_DESTINATION \}, tr\("Autre"\)\)/);
  assert.doesNotMatch(s, /=== "Autre"|!== "Autre"/);
  for (const f of fs.readdirSync(new URL("../src/gestion/js/views/", import.meta.url))) {
    const t = lire(`src/gestion/js/views/${f}`);
    assert.doesNotMatch(t, /h\("option", (null|\{\s*\}),/, `${f} : une option sans valeur prend son texte affiché`);
    assert.doesNotMatch(t, /h\("option", \{[^{}]*value: tr\(/, `${f} : un texte traduit comme valeur`);
    assert.doesNotMatch(t, /\.value [!=]== tr\(/, `${f} : une valeur comparée à un texte traduit`);
  }
});

test("V-17 : la première facture d'une agence sur mesure trouve sa variante, en français et en anglais", () => {
  for (const langue of ["fr", "en"]) {
    const v = departModele("travel_planner", { langue }).reglages.textes.variantes;
    assert.deepEqual(varianteFacture(v, v[0].id), { variante: "facture", manque: false });
  }
});

test("V-18 : une agence en anglais n'a ni rôle, ni moyen de paiement, ni mention en français", () => {
  const FRANCAIS = /[éèêàùçôî]|\b(Espèces|Virement|Autre|Lecteur|Équipe|Administrateur|Facture|Consultation|Tous)\b/;
  for (const m of MODELES) {
    const { reglages, roles } = departModele(m.id, { nom: "Douro Days", langue: "en" });
    for (const r of roles) assert.doesNotMatch(`${r.nom} ${r.description}`, FRANCAIS, m.id);
    for (const x of reglages.listes.moyens) assert.doesNotMatch(x.label, FRANCAIS, m.id);
    for (const x of reglages.textes.variantes) assert.doesNotMatch(Object.values(x).join(" "), FRANCAIS, m.id);
    assert.equal(mentionTva(reglages.conditions, true), "", "aucune mention : la case « Afficher » n'apparaît pas (editeur.mjs)");
    assert.equal(roles.filter((r) => r.tous_droits).length, 1);
    // Le rôle proposé à une invitation : celui qui travaille dans les dossiers, quel que soit l'ordre rendu par la base.
    const enBase = roles.map((r, i) => ({ ...r, id: String(i), entite_id: "e", systeme: i === 0 }));
    for (const liste of [enBase, [...enBase].reverse()]) assert.equal(rolePropose("e", liste, []).nom, "Team");
  }
  assert.match(lire("src/gestion/js/views/editeur.mjs"), /mentionTvaCase \? h\("label"/);
});

test("M-17 : le nom du logiciel vient de produit.json seul, les fichiers générés sont à jour", () => {
  for (const [f, texte] of Object.entries(attendus())) assert.equal(lire(`src/gestion/${f}`), texte, `${f} : node scripts/gestion-produit.mjs`);
  const change = attendus({ nom: "Essai & Co", nom_court: "Essai", description: "d" });
  assert.equal(JSON.parse(change["gestion.webmanifest"]).name, "Essai & Co");
  assert.match(change["index.html"], /<title>Essai &amp; Co<\/title>/);
  assert.equal(JSON.parse(change["gestion.webmanifest"]).id, "/gestion/", "l'identité technique ne change jamais : une application installée reste la même");
  assert.doesNotMatch(lire("src/gestion/gestion.webmanifest"), /zwald/i);
});

test("M-17 : l'organisation d'origine garde son application, une autre a celle du logiciel, et sans réponse de la base rien ne bouge", () => {
  const p = { application: { origine: "o1" } };
  assert.equal(identiteDe(p, "o1"), "origine");
  assert.equal(identiteDe(p, "o2"), "neutre");
  assert.equal(identiteDe({ application: { origine: null } }, "o1"), "neutre", "R445-10 : origine vidée, plus aucune agence ne garde l'ancienne");
  for (const [r, o] of [[{}, "o1"], [null, "o1"], [p, null]]) assert.equal(identiteDe(r, o), null);
});

// amorce.js dans une page minimale : ce que fait l'appareil avant toute connexion.
function amorcer(stockage) {
  const garde = new Map(Object.entries(stockage));
  const lien = (rel, href, origine) => ({ rel, href, dataset: origine ? { origine } : {}, getAttribute() { return this.href; }, setAttribute(_, v) { this.href = v; } });
  const liens = [lien("icon", "/gestion/assets/gestion-192.png", "/gestion/assets/zwald-192.png"), lien("manifest", "gestion.webmanifest", "manifest.webmanifest"), lien("apple-touch-startup-image", "assets/demarrage-neutre/x.png")];
  const fenetre = { addEventListener() {} };
  const localStorage = { getItem: (k) => garde.get(k) ?? null, setItem: (k, v) => garde.set(k, v), key: (i) => [...garde.keys()][i], get length() { return garde.size; } };
  new Function("window", "document", "localStorage", "navigator", "setTimeout", "location", lire("src/gestion/amorce.js"))(fenetre, { querySelectorAll: (s) => (s.includes('"icon"') ? liens.slice(0, 1) : liens), querySelector: () => null, readyState: "loading" }, localStorage, { language: "en" }, () => {}, {});
  return { adresses: liens.map((l) => l.href), garde, fenetre, liens };
}
const ORIGINE = ["/gestion/assets/zwald-192.png", "manifest.webmanifest", "assets/demarrage/x.png"];
const NEUTRE = ["/gestion/assets/gestion-192.png", "gestion.webmanifest", "assets/demarrage-neutre/x.png"];

test("M-17 : un téléphone déjà connecté avant le lot garde son application, un appareil neuf reçoit la neutre", () => {
  assert.deepEqual(amorcer({ "sb-abc-auth-token": "{}" }).adresses, ORIGINE);
  assert.deepEqual(amorcer({}).adresses, NEUTRE);
  // Une autre agence : appareil noté neutre avant sa connexion, il le reste même avec une session ouverte.
  const neuf = amorcer({});
  assert.equal(neuf.garde.get("gestion-identite"), "neutre");
  assert.deepEqual(amorcer({ ...Object.fromEntries(neuf.garde), "sb-abc-auth-token": "{}" }).adresses, NEUTRE);
  // Un nouvel appareil de l'agence d'origine : remis à son application après la connexion, et de nouveau à chaque ouverture.
  neuf.fenetre.gestionIdentite("origine", false);
  assert.deepEqual(neuf.liens.map((l) => l.href), ORIGINE);
  neuf.fenetre.gestionIdentite("neutre", true);
  assert.deepEqual(neuf.liens.map((l) => l.href), [NEUTRE[0], ORIGINE[1], ORIGINE[2]], "la démo change l'icône de l'onglet, jamais l'application");
});

test("FI-08 : le message de chargement raté est dans un fichier à part, permis par la politique de sécurité de la page", () => {
  const index = lire("src/gestion/index.html");
  assert.match(index, /<script async src="amorce\.js"><\/script>/);
  assert.doesNotMatch(index, /<script(?![^>]*\bsrc=)/, "aucun script en ligne : la politique de sécurité le bloquerait");
  assert.ok(index.indexOf("amorce.js") < index.indexOf('type="module" src="js/app.mjs"'));
});
