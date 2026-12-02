// En-tête des devis et factures (V-03) : aucun rectangle de texte n'en croise un autre, sur toutes les combinaisons d'adresse (une à cinq
// lignes), téléphone, licence, numéro fiscal, nom court ou long, logo absent, carré ou large, client court ou long, en-tête classique ou centré.
// Mesuré dans un vrai navigateur : à l'écran, à l'impression en A4 et en Letter, et dans la page photographiée pour le PDF et l'image (html2canvas).
//   node scripts/gestion-entete-documents.mjs [--racine <autre copie du dépôt>] [--captures <dossier>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chargerPlaywright, servir } from "./gestion-instantane-documents.mjs";

const ici = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (nom) => (process.argv.includes(`--${nom}`) ? process.argv[process.argv.indexOf(`--${nom}`) + 1] : "");
const ADRESSE = ["12 rue des Exemples", "Bâtiment C, deuxième étage", "Zone d'activité du Port", "33000 Villeneuve-des-Essais", "France"];
const LOGOS = {
  absent: "",
  carre: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#2f4858"/></svg>')}`,
  large: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="180"><rect width="900" height="180" fill="#2f4858"/></svg>')}`,
};
const TITRE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="80"><rect width="600" height="80" fill="#222"/></svg>')}`;
export const COMBINAISONS = [];
for (const entete of ["classique", "centre"]) for (const n of [1, 2, 3, 4, 5]) for (const mentions of [0, 1, 2, 3]) {
  const i = COMBINAISONS.length;
  const long = i % 3 === 1;
  COMBINAISONS.push({ entete, adresse: ADRESSE.slice(0, n - 1).concat(ADRESSE[4]).slice(0, n).join("\n"), telephone: mentions > 0 ? "+33 5 00 00 00 00" : "", licence: mentions > 1 ? "IM000000001" : "", fiscal: mentions > 2 ? "FR00 000 000 000" : "", sousTitre: i % 4 === 3 ? "Une marque de Voyages Exemple Co., Ltd." : "", logo: ["absent", "carre", "large"][i % 3], nom: long ? "Compagnie des Voyages et Excursions de la Grande Baie des Essais" : "Cap Exemple", clientLong: i % 2 === 1, langue: i % 5 === 0 ? "en" : "" });
}

// Les mêmes logos avec le titre du document en image (relecture de la PR 445, R445-06).
for (const entete of ["classique", "centre"]) for (const logo of Object.keys(LOGOS)) COMBINAISONS.push({ ...COMBINAISONS[7], entete, logo, nom: "Cap Exemple", sousTitre: "", titre: TITRE });

async function rendre(liste) {
  const { renderDocument } = await import("/gestion/js/document.mjs");
  const { completerReglages } = await import("/gestion/js/defauts.mjs");
  const { reglagesModele } = await import("/gestion/js/modeles-metier.mjs");
  const racine = document.createElement("div");
  racine.id = "feuilles";
  for (const x of liste.combinaisons) {
    const r = completerReglages(reglagesModele("travel_planner", { nom: x.nom, devise: "EUR", langue: "fr" }));
    Object.assign(r.emetteur, { nom: x.nom, adresse: x.adresse, telephone: x.telephone, licence: x.licence, numero_fiscal: x.fiscal, sous_titre: x.sousTitre, contact: "Alex Exemple\ncontact@example.com" });
    Object.assign(r.apparence, { entete: x.entete, logo: liste.logos[x.logo], ...(x.titre ? { titre_image: x.titre, type_images: { facture: x.titre, devis: x.titre } } : {}) });
    const client = x.clientLong ? { civilite: "Monsieur", prenom: "Jean-Christophe", nom: "Exemple-Delamontagne", adresse: "Résidence des Exemples, bâtiment C\n128 bis avenue du Général-Modèle prolongée\nLieu-dit Les Essais\n00000 Villeneuve-des-Essais\nBelgique", telephone: "+32 400 00 00 00" } : { civilite: "Madame", prenom: "Julie", nom: "Exemple", adresse: "", telephone: "+33 6 00 00 00 00" };
    racine.append(renderDocument({ type: "facture", dossier: { ref: "2026-0001" }, client, reglages: r, recu: 960, doc: { type: "facture", date_emission: "2026-12-02", contenu: { bandeau: "PORTUGAL - DU 10 AU 20 MARS 2027", colonnes: "total", pied: "qr", variante: "facture", langue: x.langue, equivalents: { actif: false }, prestataire: x.clientLong ? "Rio Exemple" : "", lignes: [{ id: "l", kind: "ligne", libelle: "Circuit de dix jours, deux personnes", montant: 3200 }] } } }));
  }
  document.body.replaceChildren(racine);
  await document.fonts.ready;
  await Promise.all([...racine.querySelectorAll("img")].map((i) => i.decode()));
}

// Les rectangles de chaque ligne de texte (Range.getClientRects) et des images de l'en-tête, plus le haut du bandeau de couleur.
function mesurer() {
  const defauts = [];
  document.querySelectorAll(".sheet").forEach((feuille, k) => {
    const rects = [];
    const base = feuille.getBoundingClientRect();
    const marche = document.createTreeWalker(feuille.querySelector(".sheet-tete"), NodeFilter.SHOW_TEXT);
    for (let t = marche.nextNode(); t; t = marche.nextNode()) {
      if (!t.data.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(t);
      // La boîte d'une ligne dépasse ses lettres : on garde la hauteur des lettres (72 % du corps, centrée).
      const corps = parseFloat(getComputedStyle(t.parentElement).fontSize);
      for (const c of r.getClientRects()) if (c.width > 1) rects.push({ quoi: t.data.trim().slice(0, 40), x: c.left, y: (c.top + c.bottom) / 2 - corps * 0.42, d: c.right, b: (c.top + c.bottom) / 2 + corps * 0.42 });
    }
    for (const i of feuille.querySelectorAll(".sheet-tete img")) { const c = i.getBoundingClientRect(); rects.push({ quoi: "logo", x: c.left, y: c.top, d: c.right, b: c.bottom }); if (Math.abs(c.width / c.height - i.naturalWidth / i.naturalHeight) > 0.02) defauts.push(`${k} : logo déformé`); }
    if (rects.length < 4) defauts.push(`${k} : rien à mesurer`);
    const bandeau = feuille.querySelector(".bandeau").getBoundingClientRect();
    rects.push({ quoi: "bandeau", x: bandeau.left, y: bandeau.top, d: bandeau.right, b: bandeau.bottom });
    for (const r of rects) if (r.x < base.left + 1 || r.d > base.right - 1 || r.y < base.top) defauts.push(`${k} : « ${r.quoi} » sort de la page`);
    for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
      const [p, q] = [rects[a], rects[b]];
      if (Math.min(p.d, q.d) - Math.max(p.x, q.x) > 0.5 && Math.min(p.b, q.b) - Math.max(p.y, q.y) > 0.5) defauts.push(`${k} : « ${p.quoi} » croise « ${q.quoi} »`);
    }
  });
  return defauts;
}

export async function controler({ racine = ici, captures = "" } = {}) {
  const { chromium } = chargerPlaywright();
  const serveur = await servir(racine);
  const nav = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const bilan = {};
  try {
    const page = await (await nav.newContext({ viewport: { width: 1000, height: 1200 }, serviceWorkers: "block" })).newPage();
    await page.goto(`${serveur.url}/gestion/?demo=agence`);
    await page.waitForSelector("#principal h1");
    await page.evaluate(rendre, { combinaisons: COMBINAISONS, logos: LOGOS });
    bilan["écran"] = await page.evaluate(mesurer);
    await page.evaluate(() => (document.querySelector("#feuilles").id = "zone-impression")); // celle que « Imprimer » ajoute (etat.mjs)
    await page.emulateMedia({ media: "print" });
    for (const [nom, l, h] of [["impression A4", 794, 1123], ["impression Letter", 816, 1056]]) {
      await page.setViewportSize({ width: l, height: h });
      bilan[nom] = await page.evaluate(mesurer);
    }
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => (document.querySelector("#zone-impression").id = "feuilles"));
    // L'image du PDF et l'aperçu PNG : html2canvas dessine la copie de la page qu'il a faite ; on la mesure dans son propre document.
    bilan["image et PDF (html2canvas)"] = await page.evaluate(async (source) => {
      const { default: html2canvas } = await import("/gestion/vendor/html2canvas.mjs");
      let defauts = null;
      await html2canvas(document.querySelector("#feuilles"), { scale: 0.2, logging: false, onclone: (copie) => { defauts = new Function("document", "getComputedStyle", "NodeFilter", `return (${source})()`)(copie, copie.defaultView.getComputedStyle.bind(copie.defaultView), NodeFilter); } });
      return defauts;
    }, mesurer.toString());
    if (captures) {
      fs.mkdirSync(captures, { recursive: true });
      const feuilles = page.locator(".sheet");
      for (const k of [0, 3, 7, 13, 19, 23, 31, 39]) fs.writeFileSync(path.join(captures, `entete-${String(k).padStart(2, "0")}.png`), await feuilles.nth(k).screenshot());
    }
  } finally {
    await nav.close();
    serveur.fermer();
  }
  return bilan;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bilan = await controler({ racine: arg("racine") ? path.resolve(arg("racine")) : ici, captures: arg("captures") });
  let total = 0;
  for (const [ou, d] of Object.entries(bilan)) {
    total += d.length;
    console.log(`${ou} : ${COMBINAISONS.length} combinaisons, ${d.length} défaut(s)`);
    for (const x of d.slice(0, 12)) console.log(`  ${x}`);
  }
  process.exitCode = total ? 1 : 0;
}
