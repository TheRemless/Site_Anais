// WA-09 (vague 2 du 29.11.2026) : clavier de la boîte WhatsApp. Mesuré dans la démo à 1440×900 (Chromium) : 37 tabulations avant la
// première conversation avant, 5 après (lien d'évitement puis 4). Ici, les branchements du code source et les traductions.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EN_FLUIDE } from "../src/gestion/js/i18n-en-fluide.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("WA-09 : lien d'évitement premier dans la coque, vers #principal sans changer l'adresse", () => {
  const app = lire("src/gestion/js/app.mjs");
  assert.match(app, /return h\("div", \{ class: "coque" \}, eviter, menu\(\)/, "avant le menu");
  assert.match(app, /class: "lien-evitement", href: "#principal", onclick: \(e\) => \(e\.preventDefault\(\), document\.getElementById\("principal"\)\.focus\(\)\)/);
  assert.match(lire("src/gestion/css/app.css"), /\.lien-evitement:focus \{ transform: none; \}/, "visible au focus");
});

test("WA-09 : focus sur le titre à l'ouverture, jamais pris à un champ", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /function focusTitre\(racine\)/);
  assert.match(vue, /if \(actif && actif !== document\.body && !actif\.closest\("\.wa-liste, \.wa-fil"\) && actif\.id !== "principal"\) return;/);
  assert.match(vue, /titre\.tabIndex = -1;\n  titre\.focus\(\{ preventScroll: true \}\);/);
  assert.match(vue, /if \(ouvertureNeuve\) focusTitre\(live\);/, "aussi quand la conversation change sur place");
  assert.match(vue, /const ouvertureNeuve = changerOuverte\(id\);/, "et le brouillon de la précédente part (complément)");
});

test("WA-09 : J, K, R hors d'un champ, flèches dans la liste, rien avec une fenêtre ouverte ni un modificateur", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /if \(!racine \|\| e\.defaultPrevented \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| e\.shiftKey \|\| document\.querySelector\("\.modal-fond"\)\) return;/);
  assert.match(vue, /if \(dansChamp\) return;/);
  assert.match(vue, /if \(k === "j" \|\| k === "k"\)/);
  assert.match(vue, /else if \(k === "r"\)/);
  assert.match(vue, /e\.key === "ArrowDown" \|\| e\.key === "ArrowUp"/);
  // L'aide « ? » les liste pour qui lit la boîte. Depuis la refonte fidèle (07.12.2026), l'aide arrive à l'ouverture (coque-aide.mjs) : la coque lui
  // dit si la personne lit WhatsApp quelque part.
  const app = lire("src/gestion/js/app.mjs");
  assert.match(app, /m\.ouvrirAideClavier\(\{ whatsapp: litWhatsAppQuelquePart\(\) \}\)/);
  assert.match(lire("src/gestion/js/coque-aide.mjs"), /whatsapp \? h\("h3", null, tr\("Dans WhatsApp"\)\) : null/);
  for (const t of ["Conversation suivante", "Conversation précédente", "Répondre (aller au champ de saisie)", "Aller au contenu", "Entrée ↵"]) assert.ok(EN_FLUIDE[t], t);
  // Les touches globales (g, n, ?, /) ne prennent pas j, k, r.
  assert.doesNotMatch(app, /k === "j"|k === "r"/);
});
