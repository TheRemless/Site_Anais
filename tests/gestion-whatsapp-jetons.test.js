// Jetons de design de la boîte WhatsApp (vague 2, D2, D3, D4, D7, D8, D10). Relevé de la démo (liste et trois conversations ouvertes,
// éléments visibles de « .wa ») : avant, 13 tailles de texte et 7 rayons à 1440×900 (10 et 7 à 390) ; après, 5 tailles (13, 14,4, 16, 18,4,
// 28,8 px) et 3 rayons (6, 12, 999 px) ; boutons à 44 px partout (D4 déjà réglé par WA-17). Ce test garde la règle : aucune taille ni aucun
// rayon en dur dans une règle « .wa-* ».
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { enClair } from "../src/gestion/js/views/whatsapp-explication.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("D2, D3 : les jetons existent sous les noms convenus avec l'Assistant", () => {
  const css = lire("src/gestion/css/app.css");
  for (const [k, v] of [["texte-xs", "13px"], ["texte-s", "14.4px"], ["texte-m", "16px"], ["texte-l", "18.4px"], ["texte-xl", "28.8px"], ["rayon-controle", "6px"], ["rayon-carte", "12px"], ["rayon-puce", "999px"], ["cible", "44px"]])
    assert.match(css, new RegExp(`--${k}: ${v.replace(".", "\\.")};`), k);
});

test("D2, D3 : aucune taille de texte ni aucun rayon en dur dans une règle de la boîte WhatsApp", () => {
  const fautes = [];
  for (const [i, l] of lire("src/gestion/css/app.css").split("\n").entries()) {
    const m = l.match(/^\s*([^{}@][^{}]*)\{([^{}]*)\}\s*$/);
    if (!m) continue;
    const sels = m[1].split(",").map((x) => x.trim());
    if (!sels.every((x) => /\.wa(?:-[a-z0-9-]+)?\b/.test(x) && !/\.wa-nuit|\.wa-reglages|\.wa-compte|\.wa-pieces?\b/.test(x))) continue;
    for (const d of m[2].matchAll(/\b(font-size|border-radius)\s*:\s*([^;]+)/g)) if (!/var\(--/.test(d[2]) && !/^\s*0\s*$/.test(d[2]) && !/inherit/.test(d[2])) fautes.push(`${i + 1}: ${d[1]}: ${d[2]}`);
  }
  assert.deepEqual(fautes, []);
});

test("D7 : une entreprise n'a pas la couleur des alertes ; D8 : menu ancré sous « … » dès 900 px", () => {
  const css = lire("src/gestion/css/app.css");
  assert.doesNotMatch(css, /\.wa-marque\.taxi \{[^}]*#fff4d6/, "plus de jaune pour Taxi");
  assert.doesNotMatch(css, /\.wa-pour \{[^}]*#fff4d6/, "ni pour « préparée pour … »");
  assert.match(css, /\.wa-attente\.urgente \{[^}]*#fff4d6/, "le jaune reste à l'attente urgente");
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /matchMedia\("\(min-width: 900px\) and \(hover: hover\) and \(pointer: fine\)"\)/);
  assert.match(vue, /bouton && menuAncrePossible\(\) \? menuAncre\(bouton, titre, contenu\) : modal\(titre, contenu, opts\)/, "feuille sur téléphone, comme avant");
  assert.match(vue, /if \(e\.key === "Escape"\) return void \(e\.preventDefault\(\), e\.stopPropagation\(\), fermer\(\)\);/);
  assert.match(vue, /"aria-haspopup": "menu"/);
});

test("D10 : une explication en clair la première visite, en infobulle ensuite ; jamais pour une alerte", () => {
  const stock = new Map();
  globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v) };
  assert.equal(enClair("essai"), true, "première fois : en clair");
  assert.equal(enClair("essai"), true, "même visite : reste en clair (pas de changement sous les yeux)");
  assert.equal(stock.get("gestion-explique:essai"), "1");
  delete globalThis.localStorage;
  assert.match(lire("src/gestion/js/views/whatsapp.mjs"), /explication\("faits-copier", tr\("touchez pour copier"\)/);
  assert.match(lire("src/gestion/js/views/whatsapp-etapes.mjs"), /explication\("ia-coupee", tr\(AIDE_IA_COUPEE\)/);
  assert.doesNotMatch(lire("src/gestion/js/views/whatsapp.mjs"), /explication\([^)]*(montant|retirer)/i, "les alertes de montant restent affichées");
});

test("WA-03 rejoué avec une réponse préparée (29.11.2026) : messages à 55,3 %, 55,1 % et 57,4 % du fil à 1440×900, 1280×720, 1024×768", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const outils = h\("div", \{ class: "wa-saisie-outils" \}, preparerBouton, copierBouton, ouvrirLien, morceaux\);/, "les gestes ne font plus une seconde rangée d'outils");
  assert.match(vue, /\}, tr\("préparée pour \{nom\}", \{ nom: pour\.nom \}\)\) : null,\n        gestes,/, "ils sont dans la rangée du badge");
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.wa-saisie\.preparee \.wa-saisie-tete \{ flex-wrap: nowrap; min-width: 0; \}/);
  assert.match(css, /@media not all and \(min-width: 900px\)[^{]*\{ \.wa-saisie\.preparee \.wa-saisie-tete \{ flex-wrap: wrap; \} \}/, "téléphone : retour à la ligne, aucun débordement");
  assert.match(css, /@container \(max-width: 460px\) \{ \.wa-saisie\.preparee \.wa-saisie-tete \.wa-pour \{ display: none; \} \}/);
  assert.match(vue, /h\("span", \{ class: "visuellement-cache" \}, ` \(\$\{tr\("préparée pour \{nom\}", \{ nom: pour\.nom \}\)\}\)`\)/, "l'information reste au lecteur d'écran");
});
