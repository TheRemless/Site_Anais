// Le nom et l'icône du logiciel (constats M-17 de l'audit du 02.12.2026). Une seule source : src/gestion/produit.json. Ce script en tire
//   * src/gestion/gestion.webmanifest, l'application qu'une agence installe ;
//   * le titre de index.html et de hors-ligne.html, et le nom sous l'icône de l'iPhone ;
//   * les icônes src/gestion/assets/gestion-{180,192,512}.png et gestion-maskable-512.png, dessinées depuis l'icône SVG.
// La première agence garde son application d'origine : manifest.webmanifest et ses icônes, que ce script ne touche jamais (js/identite.mjs).
// Les images de démarrage iOS se refont avec : node scripts/gestion-images-demarrage.mjs --neutre
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const gestion = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/gestion");
const lire = (f) => fs.readFileSync(path.join(gestion, f), "utf8");
const echapper = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// Les textes attendus, sans rien écrire : le test les compare aux fichiers.
export function attendus(produit = JSON.parse(lire("produit.json"))) {
  const icones = [["gestion-192.png", "192x192", "any"], ["gestion-512.png", "512x512", "any"], ["gestion-maskable-512.png", "512x512", "maskable"]].map(([f, sizes, purpose]) => ({ src: `assets/${f}`, sizes, type: "image/png", purpose }));
  const manifeste = { ...JSON.parse(lire("manifest.webmanifest")), name: produit.nom, short_name: produit.nom_court, description: produit.description, icons: icones };
  manifeste.shortcuts = manifeste.shortcuts.map((s) => ({ ...s, icons: [{ src: "assets/gestion-192.png", sizes: "192x192", type: "image/png" }] }));
  return {
    "gestion.webmanifest": `${JSON.stringify(manifeste, null, 2)}\n`,
    "index.html": lire("index.html").replace(/<title>[^<]*<\/title>/, `<title>${echapper(produit.nom)}</title>`).replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*/, `$1${echapper(produit.nom_court)}`),
    "hors-ligne.html": lire("hors-ligne.html").replace(/<title>[^<]*<\/title>/, `<title>${echapper(produit.nom)}, offline</title>`),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { default: sharp } = await import("sharp");
  const produit = JSON.parse(lire("produit.json"));
  for (const [f, texte] of Object.entries(attendus(produit))) fs.writeFileSync(path.join(gestion, f), texte);
  const svg = fs.readFileSync(path.join(gestion, produit.icone));
  for (const [nom, cote] of [["gestion-180", 180], ["gestion-192", 192], ["gestion-512", 512], ["gestion-maskable-512", 512]]) await sharp(svg, { density: 300 }).resize(cote, cote).png({ compressionLevel: 9 }).toFile(path.join(gestion, `assets/${nom}.png`));
  console.log(`Nom « ${produit.nom} », manifeste, pages et quatre icônes à jour.`);
}
