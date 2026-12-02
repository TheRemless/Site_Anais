// Lot L16 (migration 237) : le thaï suit la personne (profils.langue = 'th') et plus un droit. Une personne en thaï voit en thaï les
// écrans qui ont des textes thaïs (voucher seul, fiduciaire en écran simple, écran du chauffeur) et tous les autres en anglais, la seule
// langue de repli. Les textes thaïs de Zwald ne changent pas (instantanés de gestion-textes-neutres et gestion-noms-marques).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as i18n from "../src/gestion/js/i18n.mjs";
import { TH as TH_VOUCHER } from "../src/gestion/js/voucher-rapide-calc.mjs";
import { TEXTES_VOUCHER, FRANCAIS_VOUCHER, dateCourteVoucher } from "../src/gestion/js/textes-thai.mjs";
import * as ecran from "../src/gestion/js/courses-partenaire-calc.mjs";
import { langueDesTextes } from "../supabase/functions/rappels/calc.js";
import { languePartenaire, TH_NOTIF, messageChangement } from "../supabase/functions/rappels/partenaire.js";
import { lireDemande } from "../supabase/functions/invitation/calc.js";
import { textesParLangue } from "../supabase/functions/_socle/notifier.js";

const THAI = /[฀-๿]/;
const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const enLangue = async (code, f) => {
  i18n.forcerLangue(code);
  await i18n.pretLangue();
  try {
    return await f();
  } finally {
    i18n.forcerLangue("fr");
  }
};

test("i18n : le thaï est une langue de personne, l'interface se lit alors en anglais", async () => {
  assert.deepEqual(i18n.LANGUES.map((l) => l.code), ["fr", "en"], "les langues complètes (et des organisations) ne changent pas");
  assert.deepEqual(i18n.LANGUES_PERSONNE.map((l) => l.code), ["fr", "en", "th"]);
  assert.ok(i18n.estLangue("th") && !i18n.estLangue("de"));
  assert.equal(i18n.langueDuNavigateur(["th-TH"]), "en", "le thaï ne se déduit pas du navigateur");
  await enLangue("th", () => {
    assert.equal(i18n.langueChoisie(), "th");
    assert.equal(i18n.langueActive(), "en");
    assert.equal(i18n.enThai(), true);
    assert.equal(i18n.localeActive(), "en-GB", "dates et nombres de repli en anglais, calendrier grégorien, chiffres arabes");
    assert.equal(i18n.tr("Se déconnecter"), "Sign out");
    assert.equal(i18n.pluriel(1, "{n} jour", "{n} jours"), i18n.tr("{n} jour", { n: 1 }));
    assert.equal(i18n.dateComplete("2026-12-02"), "2 December 2026");
  });
  assert.equal(i18n.enThai(), false);
});

test("écran « Nouveau voucher » : thaï identique pour une personne en th, français ou anglais sinon, jamais de clé brute", async () => {
  const cles = Object.keys(TH_VOUCHER);
  assert.deepEqual(Object.keys(FRANCAIS_VOUCHER).sort(), [...cles].sort(), "un texte français pour chaque texte thaï");
  await enLangue("th", () => {
    for (const k of cles) assert.equal(TEXTES_VOUCHER[k], TH_VOUCHER[k], k);
    assert.equal(dateCourteVoucher("2026-11-14"), "14 พ.ย.");
  });
  for (const code of ["fr", "en"]) {
    await enLangue(code, () => {
      for (const k of cles) {
        const t = TEXTES_VOUCHER[k];
        assert.ok(typeof t === "string" && t.trim(), `${code} ${k} vide`);
        assert.doesNotMatch(t, THAI, `${code} ${k} : thaï`);
        assert.doesNotMatch(t, /\{(?!n\b)\w+\}/, `${code} ${k} : variable non remplie`);
      }
      assert.doesNotMatch(dateCourteVoucher("2026-11-14"), THAI);
    });
  }
  assert.equal(TEXTES_VOUCHER.inconnue, undefined);
  await enLangue("en", () => assert.equal(TEXTES_VOUCHER.titre, "New voucher"));
});

test("écran du chauffeur : thaï pour un compte en th, français ou anglais sinon, montants et dates compris", async () => {
  const course = { id: "c1", date_service: "2026-11-25", heure: "09:30", pickup: "Hotel Test", dropoff: "Airport Test", adultes: 2, enfants: 1, prix: 1800, paiement: "sur_place", vehicules: 1, libelle: "Private taxi", details: { bagages: "2", sieges: 1 } };
  ecran.reglerDestinataire("Alex");
  try {
    await enLangue("th", () => {
      for (const k of Object.keys(ecran.TH)) assert.equal(ecran.T[k], ecran.TH[k], k);
      assert.equal(ecran.montantTh(1800), "1,800 บาท");
      assert.equal(ecran.dateTh("2026-11-25"), "พุธ 25 พ.ย.");
    });
    for (const code of ["fr", "en"]) {
      await enLangue(code, () => {
        for (const k of Object.keys(ecran.TH)) assert.doesNotMatch(String(ecran.T[k]), THAI, `${code} ${k}`);
        const { essentiel, details } = ecran.lignesCourse(course);
        for (const l of [...essentiel, ...details]) assert.doesNotMatch(`${l.libelle} ${l.valeur}`, THAI, `${code} ${l.cle}`);
        assert.doesNotMatch(ecran.titreJour("2026-11-25", "2026-11-25"), THAI);
        assert.match(ecran.T.total, /Alex/);
      });
    }
    await enLangue("en", () => {
      assert.equal(ecran.T.total, "Commission to pay to Alex");
      assert.equal(ecran.montantTh(1800), "1,800 THB");
    });
    ecran.reglerDestinataire("");
    await enLangue("en", () => assert.equal(ecran.T.total, "Commission to pay to the team"));
  } finally {
    ecran.reglerDestinataire("");
  }
});

test("cliquet : aucun écran ne décide du thaï par un droit ou un type de compte", () => {
  const app = lire("src/gestion/js/app.mjs");
  const coque = app.slice(app.indexOf("function coqueSimple()"), app.indexOf("// Fiduciaire au menu"));
  assert.match(coque, /const th = enThai\(\)/);
  assert.doesNotMatch(coque, /lang: "th"/, "barre simple : la langue vient du compte");
  for (const f of ["src/gestion/js/views/voucher-rapide.mjs", "src/gestion/js/views/courses-partenaire.mjs", "src/gestion/js/views/fiduciaire.mjs"]) {
    assert.doesNotMatch(lire(f), /lang: "th"|lang: simple \?/, f);
  }
  const fid = lire("src/gestion/js/views/fiduciaire.mjs");
  assert.match(fid, /const thai = simple && enThai\(\);/);
  assert.doesNotMatch(fid, /simple \? remplir\(TH/, "le texte thaï de la fiduciaire ne suit plus l'absence du droit « gérer »");
  assert.doesNotMatch(lire("src/gestion/js/defauts.mjs"), /Nouveau voucher », en thaï/, "le libellé du droit ne promet plus le thaï");
  // L'écran de cette version écrit par choisir_ma_langue (237) et retombe sur definir_ma_langue (13) sans elle ; la 237 empêche
  // definir_ma_langue, appelée par l'écran d'avant, de défaire un 'th'.
  const store = lire("src/gestion/js/store-supabase.mjs");
  assert.match(store, /sb\.rpc\("choisir_ma_langue", \{ l: code \}\);\n\s*if \(fonctionAbsente\(r\.error\)\) \{/);
  assert.match(store, /return void verifie\(await sb\.rpc\("definir_ma_langue", \{ l: code \}\)\);/);
  const m237 = lire("docs/gestion/migration-237-langue-thai.sql");
  assert.match(m237, /l in \('fr', 'en'\) and langue is distinct from 'th'/);
});

test("rappels et notifications : la langue du compte décide, la même règle pour tout compte", () => {
  assert.deepEqual(["fr", "en", "th", null, undefined].map((l) => langueDesTextes(l)), ["fr", "en", "en", "fr", "fr"]);
  assert.deepEqual(["th", "en", "fr", null].map((langue) => languePartenaire({ langue })), ["th", "en", "fr", "th"]);
  const n = { genre: "nouvelle", apercu: { id: "c1", date_service: "2026-11-25", heure: "08:00", pickup: "Hotel Test", dropoff: "Airport Test", adultes: 2 } };
  assert.equal(messageChangement(n, { langue: languePartenaire({ langue: "th" }) }).titre, `${TH_NOTIF.nouvelle} · พุธ 25 พ.ย. 08:00`);
  assert.deepEqual(textesParLangue({ fr: { titre: "Bonjour" }, en: { titre: "Hello" } }).th, { titre: "Hello", corps: "" });
  assert.deepEqual(textesParLangue({ fr: { titre: "Bonjour" }, en: { titre: "Hello" }, th: { titre: "สวัสดี" } }, ["fr", "en", "th"]).th, { titre: "สวัสดี", corps: "" });
});

test("invitation : le thaï pour une personne, jamais pour une organisation", () => {
  const retour = "https://gestion.example/gestion/";
  const o = { origines: ["https://gestion.example"] };
  assert.equal(lireDemande({ action: "inviter", email: "a@b.ch", langue: "th", retour }, o).langue, "th");
  assert.equal(lireDemande({ action: "creer_client", email: "a@b.ch", organisation: "Agence Test", langue: "th", retour }, o).langue, "en");
});

test("R421-01 : la fiche d'une personne en th garde son thaï ; l'invitation propose le thaï", async () => {
  const { languesDuCompte, patchLangue } = await import("../src/gestion/js/compte-calc.mjs");
  assert.deepEqual(languesDuCompte("th").map((l) => l.code), ["fr", "en", "th"]);
  assert.deepEqual(languesDuCompte("").map((l) => l.code), ["fr", "en", "th"]);
  assert.deepEqual(languesDuCompte("de").map((l) => l.code), ["fr", "en", "th", "de"], "une valeur inconnue reste proposée, jamais effacée");
  assert.deepEqual(patchLangue("th", "th"), {}, "« Enregistrer » sans toucher à la langue : aucune clé langue");
  assert.deepEqual(patchLangue("", null), {});
  assert.deepEqual(patchLangue("en", "th"), { langue: "en" });
  assert.deepEqual(patchLangue("", "th"), { langue: null });
  const admin = lire("src/gestion/js/views/admin.mjs");
  const select = admin.slice(admin.indexOf("const selectLangue"), admin.indexOf("// Un sélecteur de rôle"));
  assert.match(select, /languesDuCompte\(valeur\)/);
  assert.doesNotMatch(select, /LANGUES\.map/);
  assert.match(admin, /\.\.\.patchLangue\(langue\.value, profil\.langue\)/);
  assert.doesNotMatch(admin, /Français ou anglais\. La personne/);
});

test("R421-04 : toute notification hors du socle donne l'anglais à un compte en th", async () => {
  const { langueNotification } = await import("../supabase/functions/demande-site/calc.js");
  assert.deepEqual(["fr", "en", "th", null, undefined].map(langueNotification), ["fr", "en", "en", "fr", "fr"]);
  const { donneesFin } = await import("../supabase/functions/agent/reprise.js");
  assert.deepEqual(donneesFin({ conversationId: "c", entiteId: "e", resultat: "ok" }).textes.th, donneesFin({ conversationId: "c", entiteId: "e", resultat: "ok" }).textes.en);
  // Chaque appel à notifier hors du socle : par notifier() du socle (qui passe par textesParLangue), ou rpc("notifier") avec des textes
  // faits par textesParLangue. Un nouvel appel direct fait échouer ce test tant qu'il n'est pas classé ici.
  const racine = new URL("../supabase/functions/", import.meta.url);
  const fichiers = [];
  const parcourir = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const u = new URL(e.name + (e.isDirectory() ? "/" : ""), dir); if (e.isDirectory()) { if (e.name !== "_socle") parcourir(u); } else if (/\.(js|ts)$/.test(e.name)) fichiers.push(u); } };
  parcourir(racine);
  const directs = [];
  for (const u of fichiers) {
    const t = fs.readFileSync(u, "utf8");
    const rel = u.pathname.split("/supabase/functions/")[1];
    if (/rpc\("notifier"/.test(t)) directs.push(rel);
    if (/\bnotifier\(\s*(db|admin|sb|service)\b/.test(t)) assert.match(t, /from "\.\.\/_socle\/notifier\.js"/, `${rel} : notifier() vient du socle`);
  }
  assert.deepEqual(directs, ["agent/index.ts"], "appels directs à rpc(\"notifier\") connus");
  assert.match(lire("supabase/functions/agent/index.ts"), /p_donnees: donneesFin\(/);
  assert.match(lire("supabase/functions/agent/reprise.js"), /textes: textesParLangue\(/);
});

test("R421-05 : le choix de langue du menu propose le thaï à une personne connectée et coche la langue choisie", () => {
  const app = lire("src/gestion/js/app.mjs");
  const sel = app.slice(app.indexOf("function selecteurLangue"), app.indexOf("function vueConnexion"));
  assert.match(sel, /const langues = etat\.session && etat\.moi \? LANGUES_PERSONNE : LANGUES;/);
  assert.match(sel, /"aria-pressed": l\.code === langueChoisie\(\)/);
  assert.doesNotMatch(sel, /langueActive\(\)/);
  assert.match(app, /\|\$\{etat\.session\.id\}\|\$\{langueChoisie\(\)\}\|\$\{MODULES/, "le menu se redessine quand la langue choisie change");
});
