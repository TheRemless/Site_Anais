// Reprise d'une démo déjà enregistrée dans le navigateur (garde-fou né de la mise en ligne du 02.12.2026 : le lot L10 a ajouté deux
// tables à la démo sans reprise, la boîte WhatsApp a disparu de « ?demo » chez qui avait ouvert la démo avant).
//
// RÈGLE : tout lot qui ajoute une table ou un champ à la démo (store-local.mjs, demo-*.mjs) ajoute dans store-local.mjs la reprise qui
// le pose aussi dans une démo déjà enregistrée. L'instantané tests/forme-demo-mise-en-ligne.json (la forme du stockage produite par le
// code de la dernière mise en ligne) n'est régénéré qu'à chaque mise en ligne (marche en tête de tests/aides-forme-demo.mjs), JAMAIS
// dans la PR qui change la démo : c'est lui qui prouve que la reprise existe.
//
// Le test fabrique, avec le code actuel, une démo neuve ramenée à la forme de l'instantané, la recharge et la compare à une démo neuve,
// pour « ?demo » et « ?demo=agence » : mêmes tables présentes et non vides, mêmes modules allumés par entreprise (moduleAllume, la
// décision du menu), même boîte WhatsApp par entreprise et mêmes indicateurs « disponible ».
// Limite : pas de DOM en Node. Le test vérifie la décision du menu et les données de chaque écran, pas le rendu.
// Si la clé de stockage du code actuel n'est plus celle de l'instantané (montée de version, v14 par exemple), l'ancienne démo est jetée
// au chargement : rien à reprendre, le test le dit en « skip ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formeDe, ramenerALaForme, chargerDemo, DEMOS_STOCKEES } from "./aides-forme-demo.mjs";
const SOURCE_STORE = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/gestion/js/store-local.mjs"), "utf8");
import { MODULES, moduleAllume } from "../src/gestion/js/modules.mjs";
import { brancherNumero, lecteurWhatsApp } from "../src/gestion/js/whatsapp-calc.mjs";
import { entreprisesDuNumero } from "../src/gestion/js/whatsapp-comptes-calc.mjs";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const INSTANTANE = JSON.parse(readFileSync(path.join(RACINE, "tests/forme-demo-mise-en-ligne.json"), "utf8"));

// Ce que l'écran tire des données chargées : rien des valeurs elles-mêmes (identifiants et dates changent d'une démo à l'autre).
function ceQueVoitLEcran(d) {
  const types = Object.fromEntries(Object.keys(d).sort().map((k) => [k, Array.isArray(d[k]) ? "tableau" : d[k] === null ? "null" : typeof d[k]]));
  const tables = Object.keys(d).filter((k) => Array.isArray(d[k])).sort();
  const nonVides = tables.filter((k) => d[k].length > 0);
  const disponibles = Object.fromEntries(Object.keys(d).filter((k) => k.endsWith("_disponible")).sort().map((k) => [k, d[k]]));
  brancherNumero(() => entreprisesDuNumero(d.entites || [], d.whatsapp_compte_entites || []));
  const parEntreprise = {};
  for (const e of [...(d.entites || [])].sort((a, b) => String(a.slug).localeCompare(String(b.slug)))) {
    const org = (d.organisations || []).find((o) => o.id === e.organisation_id) || {};
    const contexte = { reglages: (d.reglages || {})[e.id], publieSite: e.publie_site, options: org.options };
    parEntreprise[e.slug] = {
      modules: MODULES.filter((m) => moduleAllume(m.id, contexte)).map((m) => m.id),
      boiteWhatsApp: d.whatsapp_disponible === true && moduleAllume("whatsapp", contexte) && lecteurWhatsApp({ entite: e, superAdmin: true }),
    };
  }
  brancherNumero(null);
  return { types, tables, nonVides, disponibles, parEntreprise };
}

test("l'instantané de forme couvre les deux démos et vient d'une mise en ligne", () => {
  assert.match(String(INSTANTANE.commit), /^[0-9a-f]{7,40}$/);
  assert.deepEqual(Object.keys(INSTANTANE.cles || {}).sort(), Object.keys(DEMOS_STOCKEES).sort());
  for (const quelle of Object.keys(DEMOS_STOCKEES)) assert.ok(Object.keys(INSTANTANE.formes[quelle] || {}).length > 10, quelle);
});

for (const quelle of Object.keys(DEMOS_STOCKEES)) {
  const cleActuelle = SOURCE_STORE.includes(`"${(INSTANTANE.cles || {})[quelle]}"`);
  const titre = `${DEMOS_STOCKEES[quelle].recherche} : une démo enregistrée par la dernière mise en ligne se recharge comme une démo neuve`;
  if (!cleActuelle) {
    test.skip(`${titre} (clé de stockage changée depuis l'instantané : l'ancienne démo est jetée, rien à reprendre)`);
    continue;
  }
  test(titre, async () => {
    const neuve = await chargerDemo({ racine: RACINE, quelle });
    const cle = INSTANTANE.cles[quelle];
    const ancienne = new Map([[cle, JSON.stringify(ramenerALaForme(JSON.parse(neuve.stockage.get(cle)), INSTANTANE.formes[quelle]))]]);
    const reprise = await chargerDemo({ racine: RACINE, quelle, stockage: ancienne });
    const attendu = ceQueVoitLEcran(neuve.donnees);
    const obtenu = ceQueVoitLEcran(reprise.donnees);
    assert.deepEqual(obtenu.types, attendu.types, "chaque clé présente avec le même type");
    assert.deepEqual(obtenu.tables, attendu.tables, "tables présentes");
    assert.deepEqual(obtenu.nonVides, attendu.nonVides, "tables non vides");
    assert.deepEqual(obtenu.disponibles, attendu.disponibles, "indicateurs « disponible »");
    assert.deepEqual(obtenu.parEntreprise, attendu.parEntreprise, "modules allumés et boîte WhatsApp par entreprise");
    // Ce que la reprise a posé est enregistré (ses identifiants restent les mêmes au chargement suivant). Une table vide peut ne pas
    // l'être : chaque chargement la repose vide.
    const gardee = JSON.parse(reprise.stockage.get(cle));
    const stockeeNeuve = JSON.parse(neuve.stockage.get(cle));
    const vide = (v) => Array.isArray(v) && v.length === 0;
    const manquantes = Object.keys(formeDe(stockeeNeuve)).filter((k) => !(k in gardee) && !vide(stockeeNeuve[k]));
    assert.deepEqual(manquantes, [], "reprise enregistrée");
  });
}

test("?demo : la démo neuve montre WhatsApp pour les deux entreprises du numéro, pas pour la troisième", async () => {
  const { donnees } = await chargerDemo({ racine: RACINE, quelle: "demo" });
  const b = Object.fromEntries(Object.entries(ceQueVoitLEcran(donnees).parEntreprise).map(([slug, x]) => [slug, x.boiteWhatsApp]));
  assert.equal(b.excursions, true);
  assert.equal(b.taxi, true);
  const hors = Object.entries(b).filter(([slug]) => !["excursions", "taxi"].includes(slug));
  assert.ok(hors.length > 0);
  for (const [slug, v] of hors) assert.equal(v, false, slug);
});
