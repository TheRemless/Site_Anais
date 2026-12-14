// Budget de vitesse de Gestion (02.12.2026) : ce que coûte l'ouverture, mesuré sur le site construit, plus 10 % de marge. Un dépassement veut dire
// qu'un écran, une bibliothèque ou une lecture est entré dans le premier écran. On le sort (import() à l'ouverture de l'écran ou de la fenêtre) ; on
// ne relève un plafond qu'avec un relevé du banc qui le justifie (npm run build && node scripts/perf-gestion/banc.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { creer } from "../src/gestion/js/store-supabase.mjs";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(RACINE, "_site/gestion");
const lire = (f) => fs.readFileSync(path.join(SITE, f));
const ko = (fichiers) => fichiers.reduce((s, f) => s + zlib.gzipSync(lire(f), { level: 6 }).length, 0) / 1024;
const construit = () => assert.ok(fs.existsSync(path.join(SITE, "b")), "_site/gestion/b absent : lancer npm run build avant les tests");

// Valeurs obtenues le 02.12.2026 (Ko compressés, nombres de fichiers et de requêtes). Le plafond est la valeur plus 10 %.
const OBTENU = {
  codeAvantLesDonnees: 245.3, // le code qui doit arriver avant la première lecture de la base (435 avant)
  codeDeLAccueil: 72.8, // chargé pendant cette lecture (06.12.2026 : Aujourd'hui n'embarque plus le point du soir ni les réservations, ils arrivent à l'idle)
  feuille: 47.7, // app.css et document.css (74 avant)
  fichiersAnnonces: 41, // demandés par la page (69 avant) ; 06.12.2026 : +1, la feuille aujourdhui.css
  avance: 289.3, // écrans des onglets, téléchargés au repos, une fois par version (202.7 le 02.12 ; 06.12.2026, refonte : +80.3 déplacés depuis le code de l'accueil par Aujourd'hui, le point du soir et les réservations n'y sont plus, PR 484 ; +6.3 pour la fiche dossier, PR 487)
  requetesBase: 29, // lectures de la base à l'ouverture, boîte WhatsApp comprise (37 avant)
};
const tient = (nom, valeur) => assert.ok(valeur <= OBTENU[nom] * 1.1, `${nom} : ${Math.round(valeur * 10) / 10} pour un plafond de ${Math.round(OBTENU[nom] * 11) / 10}`);

const page = () => {
  const index = lire("index.html").toString();
  return { index, annonces: [...index.matchAll(/(?:href|src)="(b\/[^"]+)"/g)].map((m) => m[1]) };
};
const garde = () => JSON.parse(lire("sw.js").toString().match(/const PRECHARGE = (\[[^\]]*\]);/)[1]);

test("budget : le code et la feuille de style du premier écran", () => {
  construit();
  const { annonces } = page();
  const js = annonces.filter((f) => f.endsWith(".js"));
  tient("codeAvantLesDonnees", ko(js));
  tient("codeDeLAccueil", ko(garde().filter((f) => f.endsWith(".js") && !js.includes(f))));
  tient("feuille", ko(annonces.filter((f) => f.endsWith(".css"))));
  tient("fichiersAnnonces", annonces.length);
});

test("budget : ni la démo, ni les écrans, ni le dictionnaire anglais dans le code du démarrage", () => {
  construit();
  const { annonces } = page();
  for (const interdit of ["store-local", "i18n-en", "demo-", "whatsapp-", "agent-", "reglages-", "dashboard-", "partenaires-", "html2canvas", "demande-"]) assert.ok(!annonces.some((f) => path.basename(f).startsWith(interdit)), `${interdit} ne se charge pas au démarrage`);
  assert.match(page().index, /<link rel="preconnect" href="https:\/\/[^"]+" crossorigin>/, "la connexion à la base s'ouvre pendant le chargement");
});

// Une base qui compte : chaque requête part-elle tout de suite (ensemble) ou après la réponse d'une autre (en série) ?
function compteuse({ options = ["whatsapp"] } = {}) {
  const requetes = [];
  let vague = 0;
  const reponse = (nom, donnees) => new Promise((r) => {
    requetes.push({ nom, vague });
    setTimeout(() => ((vague = Math.max(vague, requetes.find((x) => x.nom === nom).vague + 1)), r({ data: donnees, count: donnees.length, error: null })), 5);
  });
  const from = (nom) => {
    const q = { select: () => q, eq: () => q, or: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, single: () => q, then: (ok, ko2) => reponse(nom, nom === "organisations" ? [{ id: "o", options }] : nom === "dossiers" ? [{ id: "d", apporteur_id: null }] : []).then(ok, ko2) };
    return q;
  };
  return { requetes, from, rpc: (f) => reponse(`rpc ${f}`, f === "toutes_permissions" ? ["whatsapp.lire"] : []) };
}

test("budget : les requêtes de l'ouverture, toutes ensemble dès la deuxième ouverture", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  try {
    const premiere = compteuse();
    await creer({}, { client: premiere }).charger();
    tient("requetesBase", premiere.requetes.length);
    assert.equal(premiere.requetes.filter((r) => r.vague > 0 && !/whatsapp|toutes_permissions/.test(r.nom)).length, 0, "seule la boîte WhatsApp attend l'organisation, la première fois");
    const deuxieme = compteuse();
    const lu = await creer({}, { client: deuxieme }).charger();
    assert.equal(lu.whatsapp_disponible, true);
    assert.equal(deuxieme.requetes.length, premiere.requetes.length, "pas une requête de plus");
    assert.ok(deuxieme.requetes.every((r) => r.vague === 0), `en série : ${deuxieme.requetes.filter((r) => r.vague > 0).map((r) => r.nom)}`);
    // L'option est retirée : ce qui a été lu en avance est jeté, et l'ouverture suivante ne demande plus la boîte.
    const retiree = compteuse({ options: [] });
    assert.equal((await creer({}, { client: retiree }).charger()).whatsapp_disponible, false);
    const suivante = compteuse({ options: [] });
    await creer({}, { client: suivante }).charger();
    assert.ok(!suivante.requetes.some((r) => /whatsapp/.test(r.nom)), "aucune requête WhatsApp sans l'option");
  } finally {
    delete globalThis.localStorage;
  }
});

test("avance : la page dit les fichiers des écrans des onglets, présents ; un écran n'est importé d'avance que si tous ses fichiers sont déjà là", () => {
  construit();
  const ecrans = JSON.parse(page().index.match(/<meta name="gestion-ecrans" content='([^']+)'>/)[1]);
  // Refonte de la coque : la feuille Dire (ouverte depuis la barre, aussi hors connexion) remplace l'Assistant, passé dans « Plus ».
  // Refonte fidèle (07.12.2026) : la feuille « Plus » (coque-plus.mjs) et la palette « / » (coque-recherche.mjs) arrivent à l'ouverture ; elles
  // sont gardées d'avance pour s'ouvrir hors connexion.
  assert.deepEqual(Object.keys(ecrans), ["tableau", "whatsapp", "dossiers", "dossier", "reservations", "clients", "dire", "plus", "recherche"]);
  for (const [cle, fichiers] of Object.entries(ecrans)) for (const f of fichiers) assert.ok(f.startsWith("b/") && fs.existsSync(path.join(SITE, f)), `${cle} : ${f}`);
  const app = fs.readFileSync(path.join(RACINE, "src/gestion/js/app.mjs"), "utf8");
  const avance = app.slice(app.indexOf("function avancerEcransDesOnglets"), app.indexOf('const racine = document.getElementById("app")'));
  assert.match(avance, /if \(!reponses\.every\(Boolean\)\) return;[\s\S]*await route\[2\]\.charge\(\);/, "un échec d'import peut rester dans le navigateur : les fichiers d'abord");
  assert.match(app, /navigator\.connection\.saveData/, "jamais en économie de données");
  // Une fois par version : tout ce qui est téléchargé d'avance, hors du premier écran.
  tient("avance", ko([...new Set(Object.entries(ecrans).filter(([c]) => c !== "tableau").flatMap(([, f]) => f))]));
});

test("build : la feuille d'un seul écran porte l'empreinte de son contenu, comme le reste", () => {
  construit();
  const code = fs.readdirSync(path.join(SITE, "b")).filter((f) => f.endsWith(".js")).map((f) => lire(`b/${f}`).toString()).join("\n");
  assert.ok(!/"css\/[\w-]+\.css"/.test(code), "aucune adresse css/ revalidée à chaque ouverture");
  const feuilles = [...new Set([...code.matchAll(/"(b\/[\w-]+-[0-9a-f]{10}\.css)"/g)].map((m) => m[1]))];
  // Sept feuilles d'écran, plus css/fiche.css (fiche dossier, 06.12.2026), css/assistant.css (cartes d'annulation, de météo et de rappels, historique),
  // css/retours.css (lot Signaler), css/listes.css (lot Listes) et css/liste-filtrable.css (listes filtrables, 07.12.2026) : posées par le code des écrans,
  // jamais annoncées par la page.
  // Plus css/liste-cherchable.css (choix avec recherche), css/atelier.css (atelier des vouchers et éditeur de messages) et css/corrections.css
  // (déplacer, fusionner, corbeille, modifier plusieurs tarifs), 14.12.2026.
  // css/prix-site.css (« Prix du site », 10.12.2026) de même.
  // css/ecrans.css (« Personnaliser ») aussi.
  assert.equal(feuilles.length, 18, feuilles.join(", "));
  for (const f of feuilles) assert.ok(fs.existsSync(path.join(SITE, f)), f);
});

// Les polices se gardent un an sans revalidation (netlify.toml) et leur nom ne porte pas d'empreinte : une police changée doit changer de nom, sinon
// les appareils garderaient l'ancienne.
const POLICES = {
  "bai-jamjuree-500-normal-latin.woff2": "9de7dbe9ec9a3ac0",
  "bai-jamjuree-600-normal-latin.woff2": "01f7eaf19d4ced48",
  "manrope-latin-600-normal.woff2": "f7ac6258da20ab75",
  "manrope-latin-700-normal.woff2": "d2a12c85a831e4b5",
  "montserrat-normal-latin-ext.woff2": "516507425d7f314a",
  "montserrat-normal-latin.woff2": "fdc9964050bfa24c",
  "raleway-italic-latin.woff2": "06fe877278aeaedf",
  "raleway-normal-latin-ext.woff2": "5730d3e0b43947bf",
  "raleway-normal-latin.woff2": "10f1a0ef3f349790",
};
test("polices : gardées un an, donc jamais un nouveau contenu sous un ancien nom", () => {
  const toml = fs.readFileSync(path.join(RACINE, "netlify.toml"), "utf8");
  assert.match(toml, /for = "\/gestion\/assets\/fonts\/\*"\n\s+\[headers\.values\]\n\s+Cache-Control = "public, max-age=31536000, immutable"/);
  const dossier = path.join(RACINE, "src/gestion/assets/fonts");
  const lues = Object.fromEntries(fs.readdirSync(dossier).filter((f) => f.endsWith(".woff2")).sort().map((f) => [f, crypto.createHash("sha256").update(fs.readFileSync(path.join(dossier, f))).digest("hex").slice(0, 16)]));
  for (const [f, e] of Object.entries(lues)) assert.equal(e, POLICES[f] ?? e, `${f} a changé de contenu : donnez-lui un autre nom`);
  assert.deepEqual(Object.keys(lues), Object.keys(POLICES), "police ajoutée ou retirée : mettre la liste à jour");
});
