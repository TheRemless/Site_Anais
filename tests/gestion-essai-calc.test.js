// « Demander un essai » (MR-01, migration 194) : logique pure de l'écran, mêmes limites que la fonction, routes et lien de connexion,
// préremplissage de « Nouveau client » par les identifiants de views/admin.mjs, aucun innerHTML, textes MR-08 neutres.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validerEssai, telephoneInternational, issueEnvoi, preremplissage, paysDuNavigateur, activites, codesPays, lienAppel, lienWhatsApp, lienEmail, LIMITES, AUTRE_PAYS } from "../src/gestion/js/essai-calc.mjs";
import { ACTIVITES, LIMITES as LIMITES_FONCTION, lireDemande } from "../supabase/functions/demande-essai/calc.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const valeurs = (o = {}) => ({ nom: " Personne  Fictive ", agence: "Agence Fictive", email: " Prospect@Example.invalid ", pays: "TH", indicatif: "+66", telephone: "081 234 5678", whatsapp: true, activite: "tour_agency", personnes: 3, message: "Bonjour\r\nLigne 2", consentement: true, controle_vide: "", ...o });

test("validerEssai : un formulaire complet donne exactement le corps que la fonction accepte", () => {
  const { erreurs, corps } = validerEssai(valeurs(), { langue: "en", cle: crypto.randomUUID(), jeton: "jeton" });
  assert.deepEqual(erreurs, {});
  assert.equal(corps.nom, "Personne Fictive");
  assert.equal(corps.email, "prospect@example.invalid");
  assert.equal(corps.telephone, "+66812345678");
  assert.equal(corps.message, "Bonjour\nLigne 2");
  assert.equal(corps.langue, "en");
  const lu = lireDemande(JSON.stringify(corps));
  assert.equal(lu.piege, false);
  assert.equal(lu.demande.telephone, "+66812345678");
});

test("validerEssai : chaque champ manquant ou faux a son message, sans envoi", () => {
  for (const [champ, o] of [["nom", { nom: "  " }], ["nom", { nom: "a".repeat(121) }], ["agence", { agence: "" }], ["email", { email: "a@b" }], ["pays", { pays: "" }], ["telephone", { telephone: "12" }], ["activite", { activite: "hotel" }], ["personnes", { personnes: 0 }], ["personnes", { personnes: "" }], ["message", { message: "a".repeat(601) }], ["consentement", { consentement: false }]]) {
    const r = validerEssai(valeurs(o), { cle: "c" });
    assert.equal(r.corps, null, champ);
    assert.ok(r.erreurs[champ], champ);
  }
});

test("mêmes limites et mêmes activités que la fonction demande-essai", () => {
  for (const k of ["nom", "agence", "email", "message", "personnes"]) assert.equal(LIMITES[k], LIMITES_FONCTION[k], k);
  assert.deepEqual(activites().map((a) => a.id), ACTIVITES);
  assert.ok(codesPays().includes("TH") && codesPays().at(-1) === AUTRE_PAYS);
});

test("telephoneInternational : international, local avec ou sans 0, pays à longueur fixe, autre pays, refus", () => {
  assert.equal(telephoneInternational("+41 79 123 45 67", "", ""), "+41791234567");
  assert.equal(telephoneInternational("0041 79 123 45 67", "", ""), "+41791234567");
  assert.equal(telephoneInternational("081-234-5678", "+66", "TH"), "+66812345678");
  assert.equal(telephoneInternational("912 345 678", "+351", "PT"), "+351912345678");
  assert.equal(telephoneInternational("06 12 34 56 78", "+33", "FR"), "+33612345678");
  assert.equal(telephoneInternational("7012345678", "+91", AUTRE_PAYS), "+917012345678");
  assert.equal(telephoneInternational("081 234", "", "TH"), "");
  assert.equal(telephoneInternational("abc", "+66", "TH"), "");
  assert.equal(telephoneInternational("+66 81", "", ""), "");
});

test("issueEnvoi : panne réseau, refus et réussite ont un message ; « reçue » ne dit rien de l'adresse", () => {
  assert.equal(issueEnvoi({ ok: true }).type, "ok");
  assert.equal(issueEnvoi(null).type, "erreur");
  assert.equal(issueEnvoi({ erreur: "verification" }).refaire, true);
  assert.equal(issueEnvoi({ erreur: "fermee" }).type, "ferme");
  assert.equal(issueEnvoi({ erreur: "invalide", champ: "email" }).champ, "email");
  for (const e of ["trop", "plafond", "indisponible", "xyz"]) assert.ok(issueEnvoi({ erreur: e }).texte, e);
});

test("préremplissage de Nouveau client et liens de contact sans interpréter le texte saisi", () => {
  assert.deepEqual(preremplissage({ agence: "Agence", activite: "transfers", nom: "N", email: "a@b.cd", langue: "fr", pays: "MA" }), { organisation: "Agence", modele: "transfers", nom: "N", email: "a@b.cd", langue: "fr", pays: "MA" });
  assert.equal(preremplissage({ pays: AUTRE_PAYS }).pays, "", "« Autre pays » ne propose rien");
  assert.equal(preremplissage({ activite: "autre", langue: "de" }).modele, "");
  assert.equal(preremplissage({ langue: "de" }).langue, "en");
  assert.equal(paysDuNavigateur(["fr-CH", "en"]), "CH");
  assert.equal(paysDuNavigateur(["fr"]), "");
  assert.equal(lienAppel("+66812345678"), "tel:+66812345678");
  assert.equal(lienWhatsApp("+66812345678"), "https://wa.me/66812345678");
  assert.equal(lienAppel("javascript:alert(1)"), null);
  assert.equal(lienEmail("a@b.cd"), "mailto:a@b.cd");
  assert.equal(lienEmail("x\"><script>@b.cd"), null);
});

test("les champs de « Nouveau client » que l'écran préremplit existent dans views/admin.mjs", () => {
  const admin = lire("src/gestion/js/views/admin.mjs");
  for (const id of ["nc-organisation", "nc-modele", "nc-nom", "nc-email", "nc-langue"]) assert.ok(admin.includes(`id: "${id}"`), id);
  assert.match(admin, /export function nouveauClientModal\(apres/);
});

test("app.mjs : lien « Demander un essai » sur l'écran de connexion, route publique et route de l'éditeur", () => {
  const app = lire("src/gestion/js/app.mjs");
  assert.match(app, /href: "#\/essai", style: "white-space:nowrap;display:inline-flex;align-items:center;min-height:var\(--cible\)" \}, tr\("Demander un essai"\)/);
  assert.match(app, /ROUTE_ESSAI\.test\(location\.hash\) && \(!etat\.session \|\| etat\.store\.mode === "demo"\)/);
  assert.match(app, /ROUTE_DEMANDES_ESSAI\.test\(location\.hash\) && etat\.moi && etat\.moi\.plateforme/);
});

test("écrans : jeton Turnstile refait après toute réponse refusée, clés posées ensemble ou pas du tout", () => {
  const essai = lire("src/gestion/js/views/essai.mjs");
  const apres = essai.slice(essai.indexOf('if (issue.type === "ferme")'));
  assert.match(apres, /\n\s+refaireVerification\(\);/, "refait sans condition après un refus");
  const editeur = lire("src/gestion/js/views/demandes-essai.mjs");
  assert.match(editeur, /if \(!cleSite\.value\.trim\(\) \|\| !cleSecrete\.value\.trim\(\)\)/);
});

test("R393-06 : le widget de l'écran déclare l'action que la fonction exige", async () => {
  const { ACTION_TURNSTILE } = await import("../supabase/functions/demande-essai/calc.js");
  assert.ok(lire("src/gestion/js/views/essai.mjs").includes(`action: "${ACTION_TURNSTILE}"`));
});

test("R393-12 : les durées promises à l'écran sont celles de la purge SQL", () => {
  const sql = lire("docs/gestion/migration-194-demandes-essai.sql");
  const purge = sql.slice(sql.indexOf("create or replace function purger_demandes_essai"), sql.indexOf("$$;", sql.indexOf("create or replace function purger_demandes_essai")));
  const traitee = Number((purge.match(/etat_le < now\(\) - interval '(\d+) days'/) || [])[1]);
  const maximum = Number((purge.match(/cree_le < now\(\) - interval '(\d+) days'/) || [])[1]);
  assert.equal(traitee, 90);
  assert.equal(maximum, 180, "180 jours, soit les « six mois » promis au prospect");
  const essai = lire("src/gestion/js/views/essai.mjs");
  assert.ok(essai.includes("effacées au plus tard six mois après votre demande"), "texte du prospect");
  const editeur = lire("src/gestion/js/views/demandes-essai.mjs");
  assert.ok(editeur.includes(`effacées ${traitee} jours après`) && editeur.includes(`au plus tard ${maximum} jours après`), "texte de l'éditeur");
  assert.ok(lire("docs/gestion/cron-demandes-essai.sql").includes(`${traitee} jours`) && lire("docs/gestion/cron-demandes-essai.sql").includes(`${maximum} jours`));
});

test("R393-13 : la démo nettoie comme la fonction (contrôles, bidi, largeur nulle, retours à la ligne)", async () => {
  const { nettoyerSaisie } = await import("../src/gestion/js/essai-calc.mjs");
  const { texte } = await import("../supabase/functions/demande-essai/calc.js");
  const essais = ["Nom\u0007 normal", "\u202Eevil\u200B", "a\u2028b", "  deux   espaces ", "<img src=x>", "L1\r\nL2\n\n\n\nL3\u0009fin", "\uFEFFdébut", "é".normalize("NFD")];
  for (const e of essais) {
    assert.equal(nettoyerSaisie(e), texte(e, 10_000, "x"), JSON.stringify(e));
    assert.equal(nettoyerSaisie(e, { lignes: true }), texte(e, 10_000, "x", { lignes: true }), JSON.stringify(e));
  }
  assert.match(lire("src/gestion/js/store-local.mjs"), /message: nettoyerSaisie\(brut\.message, \{ lignes: true \}\)/);
});

test("R393-04 : le lien d'invitation, en français et en anglais, ne nomme plus le fournisseur", async () => {
  const admin = lire("src/gestion/js/views/admin.mjs");
  const FR = "Le lien ne sert qu'une fois : envoyez-le tout de suite. Expiré ? « Gérer l'accès », puis « Lien pour choisir un mot de passe »."; // R398-10 : plus « expire vite », la durée est dite ailleurs
  assert.ok(admin.includes(`tr("${FR}")`), "texte français de views/admin.mjs (PR 390)");
  const textes = [...admin.matchAll(/tr\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.ok(!textes.some((t) => /Supabase/.test(t)), "aucun texte d'Administration ne nomme Supabase");
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  assert.equal(EN[FR], "The link works only once: send it right away. Expired? “Manage access”, then “Link to choose a password”.");
  assert.ok(!Object.values(EN).some((v) => /Supabase/.test(v) && /link|lien/i.test(v)), "aucune traduction de lien ne nomme Supabase");
  assert.ok(!lire("src/gestion/js/i18n-en-essai.mjs").includes("EN_ESSAI_REMPLACER"), "le correctif provisoire est retiré");
});

test("aucun innerHTML ni insertAdjacentHTML dans les écrans d'essai", () => {
  for (const f of ["src/gestion/js/views/essai.mjs", "src/gestion/js/views/demandes-essai.mjs", "src/gestion/js/essai-calc.mjs"]) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(lire(f)), f);
});

test("MR-08 : les écrans de mot de passe et d'invitation ne nomment pas le fournisseur, ne supposent pas de genre, ne parlent pas de WhatsApp", () => {
  const compte = lire("src/gestion/js/views/compte.mjs");
  const textes = [...compte.matchAll(/tr\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  for (const t of textes) assert.ok(!/Supabase|administratrice|\bElle\b.*envoie|WhatsApp/.test(t), t);
  const app = lire("src/gestion/js/app.mjs");
  const connexion = app.slice(app.indexOf("function vueConnexion"), app.indexOf("function selecteurEntite"));
  assert.ok(!/administratrice|Supabase/.test(connexion.replace(/\/\/.*$/gm, "")));
});
