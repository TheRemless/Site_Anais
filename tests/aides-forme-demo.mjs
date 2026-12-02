// Forme du stockage de la démo (localStorage) : les tables et leurs colonnes, sans les données. Sert à
// tests/gestion-demo-reprise.test.js, qui recharge une démo « enregistrée par la mise en ligne d'avant » avec le code actuel.
//
// Régénérer l'instantané (tests/forme-demo-mise-en-ligne.json) À CHAQUE MISE EN LIGNE seulement, depuis le code de master qui part en
// ligne, jamais dans la PR qui change la démo :
//   mkdir /tmp/forme-demo && git archive <commit de la mise en ligne> src/gestion/js | tar -x -C /tmp/forme-demo
//   node tests/aides-forme-demo.mjs /tmp/forme-demo <commit> > tests/forme-demo-mise-en-ligne.json
//   rm -r /tmp/forme-demo
import { pathToFileURL } from "node:url";
import path from "node:path";

const DEMOS = { demo: { recherche: "?demo", cle: "gestion-zwald-demo-v13" }, agence: { recherche: "?demo=agence", cle: "gestion-demo-agence-v2" } };
export const DEMOS_STOCKEES = DEMOS;

const estObjet = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const cles = (lignes) => [...new Set(lignes.filter(estObjet).flatMap((x) => Object.keys(x)))].sort();

// Une valeur de premier niveau : tableau de lignes (ses colonnes), objet de fiches par identifiant (comme `reglages` : les champs des
// fiches), autre objet (gardé entier : ses clés sont des identifiants tirés au hasard) ou valeur simple (son type).
export function formeDe(stocke) {
  const out = {};
  for (const k of Object.keys(stocke).sort()) {
    const v = stocke[k];
    if (Array.isArray(v)) out[k] = { type: "tableau", colonnes: cles(v) };
    else if (estObjet(v) && Object.values(v).length && Object.values(v).every(estObjet)) out[k] = { type: "fiches", champs: cles(Object.values(v)) };
    else if (estObjet(v)) out[k] = { type: "objet" };
    else out[k] = { type: v === null ? "null" : typeof v };
  }
  return out;
}

// Une démo neuve du code actuel ramenée à une forme ancienne : tables et champs absents de la forme retirés. C'est ce que trouve dans le
// navigateur le code actuel chez quelqu'un qui a ouvert la démo avant la mise en ligne.
export function ramenerALaForme(stocke, forme) {
  const out = {};
  for (const [k, f] of Object.entries(forme)) {
    if (!(k in stocke)) continue;
    const v = stocke[k];
    if (f.type === "tableau" && Array.isArray(v)) out[k] = v.map((x) => (estObjet(x) ? Object.fromEntries(Object.entries(x).filter(([c]) => f.colonnes.includes(c))) : x));
    else if (f.type === "fiches" && estObjet(v)) out[k] = Object.fromEntries(Object.entries(v).map(([id, x]) => [id, estObjet(x) ? Object.fromEntries(Object.entries(x).filter(([c]) => f.champs.includes(c))) : x]));
    else out[k] = v;
  }
  return out;
}

// Charge la démo (`demo` ou `agence`) du code rangé sous `racine` avec un stockage donné (Map). Rend { donnees, stockage }.
let n = 0;
export async function chargerDemo({ racine, quelle, stockage = new Map() }) {
  const avant = { location: globalThis.location, localStorage: globalThis.localStorage };
  globalThis.location = { search: DEMOS[quelle].recherche, hash: "", origin: "http://localhost", href: `http://localhost/gestion/${DEMOS[quelle].recherche}` };
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k), key: (i) => [...stockage.keys()][i] ?? null, get length() { return stockage.size; } };
  try {
    const url = pathToFileURL(path.join(racine, "src/gestion/js/store-local.mjs")).href;
    const { creer } = await import(`${url}?forme=${quelle}-${++n}-${Date.now()}`);
    const donnees = await creer().charger();
    return { donnees, stockage };
  } finally {
    for (const [k, v] of Object.entries(avant)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
}

// Ligne de commande : la forme des deux démos d'un code donné.
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const racine = path.resolve(process.argv[2] || ".");
  const commit = process.argv[3] || null;
  const formes = {};
  const clesStockage = {};
  for (const quelle of Object.keys(DEMOS)) {
    const { stockage } = await chargerDemo({ racine, quelle });
    // La clé de la démo de ce code : la seule qui ne porte pas « utilisateur ».
    const cle = [...stockage.keys()].find((k) => !k.includes("utilisateur"));
    clesStockage[quelle] = cle;
    formes[quelle] = formeDe(JSON.parse(stockage.get(cle)));
  }
  process.stdout.write(JSON.stringify({ commit, cles: clesStockage, formes }, null, 1) + "\n");
}
