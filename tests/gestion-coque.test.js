// Lot « Coque » (30.11.2026) : FI-04, FI-09, FI-10, FI-14, FI-16, MV-06 du second audit produit.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dureeMs, resteSquelette, SQUELETTE_DELAI_MS, SQUELETTE_MIN_MS, defautsMenu, ouvertureEcran, CLES_DU_MENU, libelleJournal, porteeJournal, droitsJournal, descripteurFocus, messageFermeture } from "../src/gestion/js/coque-calc.mjs";
import { EN_COQUE, EN_COQUE_CORRIGE } from "../src/gestion/js/i18n-en-coque.mjs";

const app = fs.readFileSync("src/gestion/js/app.mjs", "utf8");
const css = fs.readFileSync("src/gestion/css/app.css", "utf8");
const journal = fs.readFileSync("src/gestion/js/views/journal.mjs", "utf8");

test("MV-06 : deux jetons dans :root, lus par la coque, avec les mêmes valeurs de repli", () => {
  const racine = css.match(/:root\s*\{([^}]*)\}/)[1];
  assert.match(racine, /--squelette-delai: 150ms;/);
  assert.match(racine, /--squelette-min: 400ms;/);
  assert.equal(SQUELETTE_DELAI_MS, 150);
  assert.equal(SQUELETTE_MIN_MS, 400);
  assert.match(app, /getPropertyValue\("--squelette-delai"\)/);
  assert.match(app, /getPropertyValue\("--squelette-min"\)/);
  assert.equal(dureeMs(" 150ms", 1), 150);
  assert.equal(dureeMs("0.4s", 1), 400);
  assert.equal(dureeMs("", 7), 7);
  assert.equal(dureeMs("vite", 7), 7);
});

test("MV-06 : un squelette affiché reste au moins 400 ms ; jamais montré, rien à attendre", () => {
  assert.equal(resteSquelette({ montreA: null, maintenant: 1000 }), 0, "écran prêt avant 150 ms : aucun squelette");
  assert.equal(resteSquelette({ montreA: 150, maintenant: 151 }), 399, "prêt 1 ms après : il reste 399 ms");
  assert.equal(resteSquelette({ montreA: 150, maintenant: 900 }), 0, "déjà 750 ms à l'écran : plus rien");
  assert.equal(resteSquelette({ montreA: 0, maintenant: 100, min: 300 }), 200);
});

test("MV-06 : une seule attente à la fois, levée par la navigation suivante ; contenu d'un écran jamais posé dans un autre", () => {
  const aff = app.slice(app.indexOf("async function afficher()"), app.indexOf("// Ce qui suit l'affichage"));
  assert.match(aff, /const moi = \+\+rendu;\n  if \(attenteSquelette\) attenteSquelette\.lever\(\);/);
  assert.match(aff, /await patienter\(reste\);\n    if \(moi !== rendu\) return;/);
  assert.match(app, /function patienter\(ms\) \{\n  if \(attenteSquelette\) attenteSquelette\.lever\(\);/);
});

test("FI-10 : le menu signale titre répété, doublons, entrée vide et groupe vide", () => {
  assert.deepEqual(defautsMenu([{ titre: "Prestataires", items: [{ cle: "partenaires", libelle: "Partenaires", href: "#/partenaires" }] }]), []);
  const types = defautsMenu([
    { titre: "Partenaires", items: [{ cle: "partenaires", libelle: "Partenaires", href: "#/partenaires" }, { cle: "partenaires", libelle: "Partenaires", href: "#/partenaires" }, { cle: "x", libelle: "", href: "#/x" }] },
    { titre: "Vide", items: [] },
  ]).map((d) => d.type);
  for (const t of ["titre-repete", "libelle-double", "ecran-double", "entree-vide", "groupe-vide"]) assert.ok(types.includes(t), t);
  assert.match(app, /titre: tr\("Prestataires"\)/);
  assert.match(app, /titre: tr\("Pilotage"\)/);
  assert.doesNotMatch(app, /titre: tr\("Partenaires"\)|titre: tr\("Administration"\)/);
});

test("FI-16 : adresse inconnue, module absent, option absente, entrée de menu absente : fermé ; exceptions écrites", () => {
  assert.deepEqual(ouvertureEcran({ route: null }), { ouvrir: false, raison: "inconnue" });
  assert.deepEqual(ouvertureEcran({ route: "trajets", moduleFerme: true }), { ouvrir: false, raison: "entreprise" });
  assert.deepEqual(ouvertureEcran({ route: "whatsapp", moduleFerme: true, optionAbsente: true }), { ouvrir: false, raison: "option" });
  assert.deepEqual(ouvertureEcran({ route: "journal", auMenu: ["tableau"] }), { ouvrir: false, raison: "compte" });
  assert.deepEqual(ouvertureEcran({ route: "fiduciaire", auMenu: [], exception: true }), { ouvrir: true });
  assert.deepEqual(ouvertureEcran({ route: "reglages", auMenu: [], adresseAModule: true }), { ouvrir: true }, "#/memoire : le module décide");
  assert.deepEqual(ouvertureEcran({ route: "dossiers", auMenu: ["dossiers"] }), { ouvrir: true });
  assert.deepEqual(ouvertureEcran({ route: "composants", auMenu: [] }), { ouvrir: true }, "hors menu : sa propre règle");
  assert.deepEqual(ouvertureEcran({ route: "comptabilite", auMenu: ["tableau"] }), { ouvrir: false, raison: "compte" }, "Comptabilité (et les anciennes adresses de ses onglets) sans aucun droit comptable : pas d'entrée au menu");
  assert.deepEqual(ouvertureEcran({ route: "banque", moduleFerme: true, optionAbsente: true }), { ouvrir: false, raison: "option" }, "Banque sans l'option");
  // Toute route du menu de app.mjs est dans la liste des clés gardées.
  const menu = app.slice(app.indexOf("function ecrans()"), app.indexOf("].filter((s) => s.items.length);"));
  for (const [, cle] of menu.matchAll(/cle: "([\w-]+)"/g)) assert.ok(CLES_DU_MENU.includes(cle), cle);
  // Plus de retour muet : chaque fermeture passe par fermerAdresse et un message.
  assert.doesNotMatch(app.slice(app.indexOf("async function afficher()")), /if \(!trouvee\) \{\n    location\.replace/);
  assert.match(app, /if \(!trouvee\) return void fermerAdresse\(messageFermeture\("inconnue"\)\);/);
  assert.match(messageFermeture("compte", "Agence"), /Agence/);
});

test("FI-16 : Fiduciaire éteinte ne montre plus de bandeau rouge", () => {
  assert.match(css, /#principal \.fid-inactif \{ background: var\(--surface-2\); border: 1px solid var\(--bord\); color: var\(--texte\);/);
});

test("FI-14 : type de document, rôle système, portée et droits traduits par leur clé ; le reste tel quel", () => {
  assert.equal(libelleJournal("documents", "facture BL-2026-0090"), "facture BL-2026-0090", "en français, la clé est le mot");
  assert.equal(libelleJournal("documents", "proforma X"), "proforma X", "type inconnu : tel quel");
  assert.equal(libelleJournal("documents", "facture_locale XX-2026-0001"), "facture locale XX-2026-0001", "troisième type (R403-04)");
  assert.equal(libelleJournal("roles", "Chauffeurs"), "Chauffeurs");
  assert.equal(libelleJournal("roles", "Lecteur"), "Lecteur");
  assert.equal(libelleJournal("clients", ""), "");
  assert.equal(porteeJournal("toute"), "Tous les dossiers de l'entreprise");
  assert.equal(porteeJournal("autre"), null);
  assert.equal(droitsJournal(["clients.lire"]), "Voir les clients");
  assert.equal(droitsJournal(["inconnu"]), null);
  assert.match(journal, /libelleJournal\(l\.table_name, l\.libelle\)/);
  assert.doesNotMatch(journal, /\.replace\(["'/](facture|devis|Lecteur|Éditeur)/, "jamais de remplacement de chaînes");
});

test("FI-09 et textes anglais : chaque clé neuve est traduite, « Entrée » devient la touche « Enter »", () => {
  assert.equal(EN_COQUE_CORRIGE["Entrée"], "Enter");
  for (const k of ["Prestataires", "Pilotage", "choisir", "ouvrir", "fermer"]) assert.ok(EN_COQUE[k], k);
  // Refonte fidèle (07.12.2026) : la palette « / » est sortie de app.mjs vers coque-recherche.mjs, chargée à son ouverture.
  const palette = fs.readFileSync("src/gestion/js/coque-recherche.mjs", "utf8");
  assert.match(palette, /" ", tr\("choisir"\)\), h\("span", null, h\("kbd", null, tr\("Entrée"\)\), " ", tr\("ouvrir"\)\), h\("span", null, h\("kbd", null, tr\("Échap"\)\), " ", tr\("fermer"\)\)/);
  assert.doesNotMatch(app + palette, /" (choisir|ouvrir|fermer)"\)/);
  const en = fs.readFileSync("src/gestion/js/i18n-en.mjs", "utf8");
  // La ligne du lot, n'importe où dans le fichier, une seule fois (R403-03 : d'autres lots ajoutent leur ligne après).
  assert.equal(en.split("\n").filter((l) => /from "\.\/i18n-en-coque\.mjs"/.test(l)).length, 1);
});

test("FI-04 : repères de la coque, titre focalisé après navigation, annonce de repli, focus d'origine au retour", () => {
  assert.match(app, /h\(\s*"header",\s*\{ class: "menu-tete" \}/);
  assert.match(app, /h\("nav", \{ class: "menu-ecrans", "aria-label": tr\("Navigation principale"\) \}/);
  assert.match(app, /h\("main", \{ id: "principal", tabindex: "-1" \}\)/);
  assert.match(app, /id: "annonce-ecran", class: "visuellement-cache", role: "status", "aria-live": "polite"/);
  assert.match(app, /titre\.setAttribute\("tabindex", "-1"\);/);
  assert.match(app, /placerFocus\(principal, mode, hash, premier\);/);
  // Titre posé après le premier rendu (Salaires) : attendu une seconde au plus, l'annonce de repli seulement sans titre.
  assert.match(app, /const fin = Date\.now\(\) \+ 1000;/);
  assert.match(app, /if \(location\.hash !== hash \|\| document\.activeElement !== principal\) return;/);
  assert.match(css, /#principal \.titre-ecran:focus \{ outline: none; \}/);
  assert.deepEqual(descripteurFocus({ id: "a" }), { id: "a" });
  assert.deepEqual(descripteurFocus({ href: "#/dossier/1", rang: 3 }), { href: "#/dossier/1" });
  assert.deepEqual(descripteurFocus({ rang: 0 }), { rang: 0 });
  assert.equal(descripteurFocus({}), null);
});

const lire = (f) => fs.readFileSync(`src/gestion/js/${f}`, "utf8");
test("R403-01 : seule une fiche marquée introuvable ramène à l'accueil ; client en nom seul et accès réservé restent", () => {
  assert.match(app, /if \(noeud && noeud\.dataset && noeud\.dataset\.introuvable !== undefined\) \{/);
  assert.doesNotMatch(app, /classList\.contains\("vide"\) && !\(noeud\.dataset && noeud\.dataset\.titre\)/);
  assert.match(lire("views/commun.mjs"), /export function introuvable\(titre, texte, action\) \{\n  const n = vide\(titre, texte, action\);\n  n\.dataset\.introuvable = "";/);
  const marques = { "views/dossier.mjs": ["Dossier introuvable"], "views/clients.mjs": ["Client introuvable"], "views/editeur.mjs": ["Document introuvable"], "views/partenaires.mjs": ["Partenaire introuvable"], "views/reservation-rappel.mjs": ["Réservation introuvable"], "views/salaires.mjs": ["Salarié introuvable", "Fiche introuvable"] };
  for (const [f, titres] of Object.entries(marques)) for (const t of titres) assert.match(lire(f), new RegExp(`return introuvable\\(tr\\("${t}"\\)`), `${f} : ${t}`);
  // Client dont la fiche est dans une autre entreprise : son écran explicatif, jamais marqué introuvable.
  assert.match(lire("views/clients.mjs"), /if \(client\.nom_seul\) return vide\(nomClient\(client\)/);
  for (const f of ["views/salaires.mjs", "views/analyses.mjs"]) assert.doesNotMatch(lire(f), /introuvable\(tr\("Accès réservé"\)/, f);
});

test("R403-02 : Fiduciaire éteinte ouverte à fiduciaire.gerer seul ; relevés par peutVoirReleves", () => {
  assert.match(app, /: moduleActif\("fiduciaire"\) && peut\("fiduciaire\.gerer"\);/);
  assert.doesNotMatch(app.slice(app.indexOf("const fiduciaireRouvrable"), app.indexOf("function decisionEcran")), /reglages\.ecrire/);
  assert.match(app, /\/\^#\\\/fiduciaire\\\/releves\/\.test\(hash\) \? peutVoirReleves\(peut, \{ voitTout: voitToutDans\(etat\.entiteId\), reglages: etat\.db\.reglages \}\)/);
});

test("R403-05 : la clé de la coque suit la case Assistant et les droits du rôle", () => {
  assert.match(app, /\|\$\{agentActif\(etat\.db\.reglages\)\}\|\$\{\[\.\.\.permissionsDe\(etat\.entiteId\)\]\.sort\(\)\.join\(","\)\}`;/);
});

test("R403-06 : Tarifs ne réécrit l'adresse que s'il est encore l'écran demandé", () => {
  assert.match(lire("views/tarifs.mjs"), /if \(location\.hash\.startsWith\("#\/tarifs"\)\) history\.replaceState\(null, "", `#\/tarifs\?\$\{p\}`\);/);
});
