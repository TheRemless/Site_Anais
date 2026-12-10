// Ouverture rapide de Gestion (19.11.2026) : au build, le JS de l'outil est regroupé en quelques fichiers aux noms empreintés par leur contenu,
// au lieu de 80 modules découverts en cascade et revalidés un par un à chaque ouverture (une à deux minutes sur un téléphone en Thaïlande).
//   * gestion/b/app-<empreinte>.js et ses morceaux partagés : tout ce qu'il faut pour le premier écran ;
//   * gestion/b/<écran>-<empreinte>.js : les écrans chargés à la demande (import() dans le code) le restent ;
//   * gestion/b/app-<empreinte>.css, document-<empreinte>.css : les deux feuilles de style, mêmes règles dans le même ordre, sans commentaires ni
//     blancs (b/ est voisin de css/, leurs adresses relatives ../assets/… restent justes) ;
//   * gestion/index.html annonce ces fichiers ; gestion/sw.js reçoit leur liste pour les garder (deuxième ouverture sans réseau pour eux).
// Un nom empreinté ne change jamais de contenu : cache d'un an (netlify.toml). index.html, version.json et sw.js restent revalidés à chaque
// ouverture : une nouvelle version arrive toujours (règle « jamais une ancienne version »). Les sources restent publiées telles quelles
// (page hors connexion, contrôle de version de secours, prévisualisation locale sans build).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DOSSIER = "b";
const empreinte = (contenu) => crypto.createHash("sha256").update(contenu).digest("hex").slice(0, 10);

// Clé d'onglet (app.mjs, ongletsMobiles) → écran. L'accueil en fait partie : l'outil peut s'ouvrir sur un autre écran.
// Refonte de la coque (06.12.2026) : l'Assistant a quitté la barre du bas, la feuille Dire y entre. L'écran Assistant se télécharge pendant
// qu'une réponse demandée depuis la feuille se prépare (dire.mjs) ou au survol de son lien.
const ECRANS_DAVANCE = { tableau: "js/views/dashboard.mjs", whatsapp: "js/views/whatsapp.mjs", dossiers: "js/views/dossiers.mjs", dossier: "js/views/dossier.mjs", reservations: "js/views/reservations.mjs", clients: "js/views/clients.mjs", dire: "js/dire.mjs", plus: "js/coque-plus.mjs", recherche: "js/coque-recherche.mjs" };

const compacter = (esbuild, css) => esbuild.transformSync(css, { loader: "css", minifyWhitespace: true, legalComments: "none", logLevel: "warning" }).code;

async function regrouperGestion({ source, sortie }) {
  // Serveur de développement d'Eleventy (npm run serve) : les copies peuvent être servies depuis src/ sans être écrites dans _site.
  // Sans page ni service worker publiés, il n'y a rien à regrouper : l'outil y tourne sur ses sources, comme avant.
  if (!fs.existsSync(path.join(sortie, "index.html")) || !fs.existsSync(path.join(sortie, "sw.js"))) return null;
  const esbuild = require("esbuild");
  const dossier = path.join(sortie, DOSSIER);
  fs.rmSync(dossier, { recursive: true, force: true });
  fs.mkdirSync(dossier, { recursive: true });
  // Feuilles de style : nom empreinté, commentaires et blancs retirés (un tiers de moins à télécharger). Seulement eux : aucune règle fusionnée,
  // réécrite ou déplacée (minifyWhitespace, pas minify).
  const css = {};
  for (const f of fs.readdirSync(path.join(source, "css")).filter((f) => f.endsWith(".css")).sort()) {
    const contenu = compacter(esbuild, fs.readFileSync(path.join(source, "css", f), "utf8"));
    const cible = `${DOSSIER}/${f.replace(/\.css$/, "")}-${empreinte(contenu)}.css`;
    fs.writeFileSync(path.join(sortie, cible), contenu);
    css[f] = cible;
  }

  // Les feuilles d'un seul écran (css/banque.css, css/admin.css…) sont posées par le code de l'écran : leur adresse y devient l'adresse empreintée,
  // gardée un an et par le service worker comme le reste, au lieu d'être revalidée à chaque ouverture (l'écran s'affichait sans elle, puis bougeait).
  const adressesEmpreintees = {
    name: "feuilles-empreintees",
    setup: (build) =>
      build.onLoad({ filter: /[\\/]gestion[\\/]js[\\/].*\.mjs$/ }, ({ path: fichier }) => {
        const texte = fs.readFileSync(fichier, "utf8");
        return { contents: texte.replace(/"css\/([\w-]+\.css)"/g, (tout, f) => { if (!css[f]) throw new Error(`regrouper-gestion : ${tout} absente de css/`); return JSON.stringify(css[f]); }), loader: "js" };
      }),
  };

  const resultat = await esbuild.build({
    entryPoints: [path.join(source, "js/app.mjs")],
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
    outdir: dossier,
    entryNames: "[name]-[hash]",
    chunkNames: "[name]-[hash]",
    metafile: true,
    legalComments: "none",
    plugins: [adressesEmpreintees],
    logLevel: "warning",
    // html2canvas (vendor/, recopiée telle quelle) a un « case » en double sans effet : on ne la modifie pas, l'avertissement est tu.
    logOverride: { "duplicate-case": "silent" },
    // Les licences des bibliothèques recopiées (vendor/) restent publiées à côté de leurs sources.
  });
  const sorties = resultat.metafile.outputs;
  const nom = (p) => path.relative(sortie, path.resolve(p)).split(path.sep).join("/");
  const entree = Object.keys(sorties).find((p) => sorties[p].entryPoint && /js\/app\.mjs$/.test(sorties[p].entryPoint));
  if (!entree) throw new Error("regrouper-gestion : point d'entrée app.mjs introuvable dans le résultat");
  // Les morceaux que le premier écran importe directement : annoncés d'avance (un seul aller-retour au lieu d'une cascade).
  const statiques = (depart) => {
    const vus = new Set();
    const pile = [depart];
    while (pile.length) for (const i of sorties[pile.pop()].imports) if (i.kind === "import-statement" && !vus.has(i.path)) (vus.add(i.path), pile.push(i.path));
    return [...vus];
  };
  const sortieDe = (fichier) => {
    const s = Object.keys(sorties).find((p) => sorties[p].entryPoint && path.resolve(sorties[p].entryPoint) === path.resolve(source, fichier));
    if (!s) throw new Error(`regrouper-gestion : ${fichier} n'a pas son fichier à part`);
    return s;
  };
  // La connexion à la base (store-supabase) est demandée par le code une fois lancé : annoncée avec le reste, elle arrive en même temps que lui.
  const connexion = sortieDe("js/store-supabase.mjs");
  const premiers = [...new Set([...statiques(entree), connexion, ...statiques(connexion)])].filter((p) => p !== entree).map(nom);
  // L'accueil se charge pendant la lecture de la base (import() de app.mjs) : pas annoncé, il passerait devant le code du démarrage sur une ligne
  // lente, mais gardé d'avance par le service worker comme le reste du premier écran.
  const accueil = sortieDe("js/views/dashboard.mjs");
  // La colonne de droite d'Aujourd'hui (aujourdhui-cote.mjs) s'importe après l'affichage de la journée : son code est gardé d'avance avec celui de l'accueil.
  const cote = sortieDe("js/views/aujourdhui-cote.mjs");
  const duAccueil = [...new Set([accueil, ...statiques(accueil), cote, ...statiques(cote)].map(nom))].filter((f) => f !== nom(entree) && !premiers.includes(f));

  // index.html : la feuille de style empreintée, le point d'entrée regroupé et ses morceaux annoncés.
  const fichierIndex = path.join(sortie, "index.html");
  let index = fs.readFileSync(fichierIndex, "utf8");
  index = index.replace(/^<!-- Les modules du premier écran[^\n]*\n/m, "").replace(/^<link rel="modulepreload" href="[^"]+">\n/gm, "");
  // Les feuilles annoncées par index.html (app.css, document.css, et celle de chaque lot de la refonte : aujourdhui.css, fiche.css…), dans l'ordre de la page.
  const nomsFeuilles = [...index.matchAll(/<link rel="stylesheet" href="css\/([\w-]+\.css)">/g)].map((m) => m[1]);
  for (const f of ["app.css", "document.css"]) if (!nomsFeuilles.includes(f)) throw new Error(`regrouper-gestion : css/${f} introuvable dans index.html`);
  const feuillesDeLaPage = nomsFeuilles.map((f) => css[f]);
  for (const [f, cible] of Object.entries(css)) index = index.replace(`href="css/${f}"`, `href="${cible}"`);
  const precharges = premiers.map((p) => `<link rel="modulepreload" href="${p}">\n`).join("");
  index = index.replace('<script type="module" src="js/app.mjs"></script>', `${precharges}<script type="module" src="${nom(entree)}"></script>`);
  // La connexion à la base s'ouvre pendant que le code arrive : trois allers-retours de moins avant la première lecture. L'adresse vient de config.mjs.
  const base = (fs.readFileSync(path.join(source, "js/config.mjs"), "utf8").match(/SUPABASE_URL:\s*"(https:\/\/[^"/]+)/) || [])[1];
  // Ancrée sur le script d'amorce, tout en haut de <head> (la police Raleway n'est plus annoncée depuis la refonte de la coque, 06.12.2026).
  if (base) index = index.replace('<script async src="amorce.js"></script>\n', `$&<link rel="preconnect" href="${base}" crossorigin>\n`);
  // Les fichiers de chaque écran des onglets, pour les télécharger d'avance une fois la page au repos (avancerEcransDesOnglets, app.mjs).
  const dejaLa = new Set([nom(entree), ...premiers, ...duAccueil]);
  const ecrans = Object.fromEntries(Object.entries(ECRANS_DAVANCE).map(([cle, f]) => [cle, [sortieDe(f), ...statiques(sortieDe(f))].map(nom).filter((x) => cle === "tableau" || !dejaLa.has(x)).filter((x) => x !== nom(entree) && !premiers.includes(x))]));
  index = index.replace("</title>\n", `</title>\n<meta name="gestion-ecrans" content='${JSON.stringify(ecrans)}'>\n`);
  if (!index.includes(nom(entree))) throw new Error("regrouper-gestion : balise du point d'entrée introuvable dans index.html");
  fs.writeFileSync(fichierIndex, index);

  // Service worker : il garde d'avance ce qu'il faut pour le premier écran (point d'entrée, morceaux annoncés, feuilles de style) ; un écran
  // chargé à la demande est gardé la première fois qu'il sert (pas de téléchargement d'écrans jamais ouverts sur un téléphone en 4G).
  // Sa version suit TOUS les fichiers regroupés : le navigateur installe le nouveau service worker, qui efface les fichiers d'avant.
  const { fichiers, version: versionSw } = empreinteRegroupes(sortie);
  const precharge = [nom(entree), ...premiers, ...feuillesDeLaPage, ...duAccueil, css["formulaires-taches.css"]];
  const fichierSw = path.join(sortie, "sw.js");
  const sw = fs.readFileSync(fichierSw, "utf8");
  const marque = /const PRECHARGE = \[\];\nconst VERSION_APP = "source";/;
  if (!marque.test(sw)) throw new Error("regrouper-gestion : marque PRECHARGE / VERSION_APP introuvable dans sw.js");
  fs.writeFileSync(fichierSw, sw.replace(marque, `const PRECHARGE = ${JSON.stringify(precharge)};\nconst VERSION_APP = "${versionSw}";`));
  return { entree: nom(entree), premiers, css: feuillesDeLaPage, fichiers, precharge, versionSw };
}

// L'empreinte de la liste des fichiers regroupés publiés (leurs noms portent déjà l'empreinte de leur contenu).
function empreinteRegroupes(sortie) {
  const fichiers = fs.readdirSync(path.join(sortie, DOSSIER)).sort().map((f) => `${DOSSIER}/${f}`);
  return { fichiers, version: empreinte(fichiers.join("\n")) };
}

module.exports = { regrouperGestion, empreinteRegroupes, DOSSIER };
