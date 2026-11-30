// tests/gestion-style-jetons.test.js : lot « Style et mouvement » (L12 de l'audit produit du 29.11.2026).
// La feuille de Gestion ne tient que par ses jetons : cinq tailles de texte, trois rayons, un pas d'espacement de 4 px, trois durées,
// trois courbes (et le cycle linéaire des indicateurs d'attente). Ces tests refusent une valeur en dur ajoutée plus tard, hors des
// gabarits imprimés (vouchers en mm et pt, aperçu du bandeau du site public, textes thaïs) qui reproduisent un document.
// Ils vérifient aussi qu'on n'anime que transform et opacity, et les règles du champ de fichier (FI-15).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CSS = fs.readFileSync(path.join(__dirname, "..", "src/gestion/css/app.css"), "utf8");
const sansCommentaires = CSS.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

// Règles simples [sélecteur, corps, contexte @].
function regles(css) {
  const out = [];
  const pile = [];
  let debut = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") (pile.push({ tete: css.slice(debut, i).trim(), ouv: i }), (debut = i + 1));
    else if (c === "}") {
      const haut = pile.pop();
      if (!haut) continue;
      const corps = css.slice(haut.ouv + 1, i);
      if (!haut.tete.startsWith("@") && !corps.includes("{")) out.push({ sel: haut.tete, corps, ctx: pile.map((p) => p.tete).join(" > ") });
      debut = i + 1;
    } else if (c === ";" && !pile.length) debut = i + 1;
  }
  return out;
}
const IMPRIME = /\.voucher|\.v-[a-z]|\.vt-|\.vs-|site-notice|\[lang="th"\]|#zone-impression|\.bsite-apercu-bloc/;
const horsGabarit = regles(sansCommentaires).filter((r) => !/print/.test(r.ctx) && r.sel !== ":root" && !/^(from|to|\d+%)/.test(r.sel) && !r.sel.split(",").every((x) => IMPRIME.test(x)));
const declarations = (prop) => horsGabarit.flatMap((r) => [...r.corps.matchAll(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, "g"))].map((m) => ({ sel: r.sel.replace(/\s+/g, " "), val: m[1].trim() })));

test("tailles de texte : seulement les jetons --texte-xs à --texte-xl (ou relatives au parent)", () => {
  const fautes = declarations("font-size").filter((d) => !/^var\(--texte-(xs|s|m|l|xl)\)$/.test(d.val) && !/^(inherit|[\d.]+em)$/.test(d.val));
  assert.deepEqual(fautes, []);
});

// Exceptions dessinées : 2 px pour un filet ou une barre fine, 4 px pour la pointe d'une bulle de discussion (coin seul, PR 372).
test("rayons : seulement --rayon-controle, --rayon-carte, --rayon-puce, --rayon, 0 ou un pourcentage (filet 2 px, pointe de bulle 4 px)", () => {
  const fautes = declarations("border(?:-(?:top|bottom)-(?:left|right))?-radius").filter((d) => {
    const v = d.val.split(/\s+/);
    return v.some((x) => !/^(0|inherit|\d+%|var\(--rayon(-controle|-carte|-puce)?\)|2px)$/.test(x) && !(x === "4px" && v.length === 4));
  });
  assert.deepEqual(fautes, []);
});

test("espacements : marges, remplissages et écarts au pas de 4 px (1 à 3 px permis pour un ajustement optique)", () => {
  const fautes = declarations("(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?").filter((d) => [...d.val.matchAll(/(-?[\d.]+)(px|rem)\b/g)].some(([, n, u]) => {
    const v = Math.abs(u === "rem" ? n * 16 : +n);
    return v > 3 && v % 4 !== 0;
  }));
  assert.deepEqual(fautes, []);
});

test("mouvement : aucune durée ni courbe en dur, seulement les jetons de :root", () => {
  const anim = sansCommentaires.match(/(?:transition|animation)(?:-duration|-timing-function|-delay)?\s*:[^;}]+/g) || [];
  const enDur = anim.filter((d) => /\d*\.?\d+m?s\b/.test(d.replace(/\b0s\b/g, "")) || /cubic-bezier|\bease(-in|-out|-in-out)?\b|\blinear\b|steps\(/.test(d));
  assert.deepEqual(enDur, []);
  const racine = sansCommentaires.match(/:root\s*\{([^}]*)\}/)[1];
  const durees = [...racine.matchAll(/--duree[a-z-]*:\s*([^;]+)/g)].map((m) => m[1].trim());
  assert.deepEqual(durees, ["120ms", "200ms", "280ms"], "trois durées");
  for (const c of ["--courbe-entree", "--courbe-sortie", "--courbe-ressort", "--distance", "--cycle-attente"]) assert.ok(racine.includes(`${c}:`), c);
});

test("budget : on n'anime ni width, ni height, ni top, ni left, ni box-shadow, jamais « all », aucun will-change permanent", () => {
  const transitions = sansCommentaires.match(/transition(?:-property)?\s*:[^;}]+/g) || [];
  const interdites = transitions.filter((t) => /\b(width|height|top|left|right|bottom|box-shadow|all|margin|padding)\b/.test(t.replace(/^transition(-property)?\s*:/, "")));
  assert.deepEqual(interdites, []);
  assert.equal(/will-change/.test(sansCommentaires), false);
  for (const k of sansCommentaires.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\})\s*\}/g)) {
    const props = [...k[2].matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    assert.deepEqual(props.filter((p) => !["opacity", "transform"].includes(p)), [], `@keyframes ${k[1]}`);
  }
});

test("mouvement réduit : plus de règle qui coupe tout, l'attente reste vivante (elle respire)", () => {
  assert.equal(/prefers-reduced-motion: reduce\)\s*\{\s*\*\s*\{\s*transition:\s*none/.test(sansCommentaires), false);
  const bloc = sansCommentaires.slice(sansCommentaires.lastIndexOf("@media (prefers-reduced-motion: reduce) {"));
  assert.match(bloc, /--distance: 0px/);
  assert.match(bloc, /squelette-ligne \{ animation: respirer/);
  assert.match(bloc, /en-cours::before \{ animation-name: respirer/);
});

test("cibles : boutons petits, liens-boutons et boutons icônes à 44 px", () => {
  assert.match(CSS, /\.petit \{ min-height: 44px;/);
  assert.match(CSS, /\.lien \{ background: none; border: 0; padding: 0 4px; min-height: 44px;/);
  assert.match(CSS, /\.bouton-icone \{[^}]*width: var\(--cible\); height: var\(--cible\);/);
  assert.equal(/min-height: (32|36|40)px/.test(sansCommentaires.replace(/\.wa-bulle-outil \{[^}]*\}/, "").replace(/\.tirer \{[^}]*\}/, "")), false);
});

test("champ de fichier : formats, poids et refus", async () => {
  const { refusFichier, formatsTexte, poidsTexte } = await import("../src/gestion/js/mouvement.mjs");
  assert.equal(formatsTexte("image/*"), "images (PNG, JPG, SVG…)");
  assert.equal(formatsTexte("application/json,.json"), "JSON");
  assert.equal(formatsTexte(""), "Tous les fichiers");
  assert.equal(poidsTexte(2048), "2 Ko");
  assert.equal(poidsTexte(5 * 1024 * 1024), "5 Mo");
  assert.equal(refusFichier({ name: "logo.png", type: "image/png", size: 1000 }, { accept: "image/*", max: 5 * 1024 * 1024 }), null);
  assert.match(refusFichier({ name: "contrat.pdf", type: "application/pdf", size: 1000 }, { accept: "image/*" }), /n'est pas d'un format admis/);
  assert.match(refusFichier({ name: "photo.jpg", type: "image/jpeg", size: 6 * 1024 * 1024 }, { accept: "image/*", max: 5 * 1024 * 1024 }), /pèse 6 Mo : 5 Mo au plus/);
  assert.equal(refusFichier({ name: "sauvegarde.JSON", type: "", size: 10 }, { accept: "application/json,.json" }), null);
});

test("anglais : chaque texte du lot a sa traduction, branchée par une seule ligne de i18n-en.mjs", async () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src/gestion/js/i18n-en.mjs"), "utf8").trim().split("\n");
  // Une seule ligne, n'importe où dans le fichier : les autres lots ajoutent les leurs après (R389-04).
  assert.equal(src.filter((l) => /^import \{ EN_STYLE \} from "\.\/i18n-en-style\.mjs"; for /.test(l)).length, 1);
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  const mouvement = fs.readFileSync(path.join(__dirname, "..", "src/gestion/js/mouvement.mjs"), "utf8");
  const cles = [...mouvement.matchAll(/\btr\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.deepEqual(cles.filter((k) => !(k in EN)), []);
});

// R389-01 : la classe .sous de l'interface (pas de 4 px) ne déplace pas le bloc « Montant reçu » de la facture imprimée et du PDF.
test("documents : .sheet .lignes.sous garde sa marge de 6 px, quoi que devienne .sous dans l'interface", () => {
  const doc = fs.readFileSync(path.join(__dirname, "..", "src/gestion/css/document.css"), "utf8");
  assert.match(doc, /\.sheet \.lignes\.sous \{ margin-top: 6px; \}/);
});

// R389-03 : une fenêtre ouverte rend le reste de la page inerte, mais pas les zones d'annonce posées sur <body>.
test("inertie : les zones d'annonce (aria-live, role status ou alert) restent hors de l'inertie", () => {
  const m = fs.readFileSync(path.join(__dirname, "..", "src/gestion/js/mouvement.mjs"), "utf8");
  assert.match(m, /el\.matches\("\[aria-live\], \[role=status\], \[role=alert\]"\)/);
  assert.match(m, /!annonce/);
});
