// 07.12.2026, Jérémy : « Anaïs n'utilise pas ton bouton call », « il ne sert à rien ». Plus de bouton « Appeler » dans les écrans de
// l'agence. Restent les numéros affichés en lien (partenaire sur la feuille du jour, rappel avant le départ) et l'écran du chauffeur
// partenaire, qui n'est pas le sien.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const vues = "src/gestion/js/views";
test("aucun écran ne pose de bouton Appeler", () => {
  const fautifs = fs.readdirSync(vues).filter((f) => f.endsWith(".mjs")).flatMap((f) => (/tr\("Appeler( \{nom\})?"/.test(fs.readFileSync(`${vues}/${f}`, "utf8")) ? [f] : []));
  assert.deepEqual(fautifs, []);
});

// Un bouton à icône seule passerait l'essai du dessus : la liste des écrans qui gardent un numéro cliquable est fermée.
test("un lien d'appel n'existe que là où un numéro s'affiche déjà", () => {
  const avec = fs.readdirSync(vues).filter((f) => f.endsWith(".mjs") && /[`"']tel:\$\{|href: `tel:|lienAppel\(|telLien\(/.test(fs.readFileSync(`${vues}/${f}`, "utf8"))).sort();
  assert.deepEqual(avec, ["courses-partenaire.mjs","demandes-essai.mjs","feuille-jour.mjs","partenaires.mjs","reservation-rappel.mjs"]);
});
