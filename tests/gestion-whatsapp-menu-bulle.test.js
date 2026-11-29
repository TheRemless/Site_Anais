// Lot C, point 2 (vague 2 du 29.11.2026) : menu de bulle. « Copier le message » par clic droit, appui long (Android) ou le bouton « … » au
// survol (souris). Répondre et réagir ne sont pas montrés : doc Telnyx lue le 29.11.2026, la coexistence n'en dit rien et le schéma de
// l'API n'a pas le champ de citation (context) ; à tester avec Telnyx avant de les proposer.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EN_FLUIDE } from "../src/gestion/js/i18n-en-fluide.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("lot C2 : copier un message, jamais un message supprimé ni une bulle en cours d'envoi", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /if \(!m \|\| m\.supprime_le\) return "";/);
  assert.match(vue, /document\.addEventListener\("contextmenu"/);
  assert.match(vue, /String\(window\.getSelection && window\.getSelection\(\)\)/, "un texte sélectionné garde le menu du navigateur");
  assert.match(vue, /matchMedia\("\(hover: hover\) and \(pointer: fine\)"\)/, "le bouton au survol, souris seulement");
  assert.doesNotMatch(vue, /tr\("Répondre à ce message"\)|tr\("Réagir"\)/, "ni répondre ni réagir tant que Telnyx ne l'a pas confirmé");
  for (const t of ["Copier le message", "Actions du message"]) assert.ok(EN_FLUIDE[t], t);
});
