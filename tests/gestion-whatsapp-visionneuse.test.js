// WA-13 (vague 2 du 29.11.2026) : visionneuse avec navigation. Rejoué dans la démo (« Nina », 18 photos) : avant, une photo seule, flèches
// sans effet, aucun téléchargement ; après, « 16 sur 18 » puis « 17 sur 18 » à la flèche droite, Télécharger, boutons aux bornes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EN_FLUIDE } from "../src/gestion/js/i18n-en-fluide.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("WA-13 : liste et index, précédente, suivante, flèches, balayage, compteur, télécharger, zoom", () => {
  const v = lire("src/gestion/js/visionneuse.mjs");
  assert.match(v, /export function ouvrirVisionneuse\(\{ src, alt = "", original = null, ferme: apres = null, liste = null, index = 0 \}\)/, "l'appel d'avant (Assistant : src, alt, original) reste valable");
  assert.match(v, /if \(plusieurs && \(e\.key === "ArrowLeft" \|\| e\.key === "ArrowRight"\)\)/);
  assert.match(v, /Math\.abs\(dx\) >= 50 && Math\.abs\(dx\) > Math\.abs\(dy\) \* 1\.5 && !zoomPage/, "balayage horizontal net, jamais pendant un pincement");
  assert.match(v, /tr\("\{n\} sur \{total\}", \{ n: i \+ 1, total: liste\.length \}\)/);
  assert.match(v, /precedenteB\.disabled = i === 0;/);
  assert.match(v, /suivanteB\.disabled = i === liste\.length - 1;/);
  assert.match(v, /telecharger\.setAttribute\("download"/);
  assert.match(v, /image\.addEventListener\("dblclick"/);
  assert.match(v, /if \(moi !== tour \|\| ouverte !== api\) return;/, "une photo lente n'écrase pas la suivante");
  assert.match(v, /a:not\(\[hidden\]\), button:not\(:disabled\)/, "le focus reste dans la fenêtre, sans bouton caché");
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.visionneuse-nav \{ position: absolute;[^}]*width: 48px; height: 48px;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.visionneuse-image \{ transition: none; \} \}/);
  for (const t of ["Photo précédente", "Photo suivante", "{n} sur {total}"]) assert.ok(EN_FLUIDE[t], t);
});

test("WA-13 : la boîte passe toutes les photos lisibles du fil, téléchargement par lien signé", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /export const photosDuFil = \(messages = \[\]\) => messages\.filter\(\(m\) => !m\.supprime_le && !estLocal\(m\)\)/);
  assert.match(vue, /etat\.store\.whatsappLienMedia\(m, \{ telecharger: true \}\)/);
  assert.match(vue, /ouvrirVisionneuse\(\{ src: lien, alt, original: \/\^https:\/\.test\(lien\) \? lien : null, liste, index: Math\.max\(0, index\) \}\);/);
  // Le fichier de l'Assistant n'est pas touché (même appel qu'avant).
  assert.match(lire("src/gestion/js/views/agent-pieces.mjs"), /ouvrirVisionneuse\(/);
});
