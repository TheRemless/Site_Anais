// Parcours de contrôle de Gestion dans un vrai navigateur, sur le site construit et des données inventées : ce que les tests de logique ne voient pas.
//   npm run build && node scripts/perf-gestion/parcours.mjs
// Tous les écrans du menu dans les trois entreprises (téléphone et ordinateur), la fenêtre « Confirmer » chargée au clic, les replis selon la largeur,
// l'avertissement avant de fermer des réglages modifiés, les écrans quittés qui sortent de la mémoire, la boîte WhatsApp au-delà de 500 conversations.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { demarrer } from "./serveur.mjs";
import { lancer, TELEPHONE, ORDINATEUR } from "./navigateur.mjs";
import { grossir, baseFactice } from "./donnees.mjs";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLE = fs.readFileSync(path.join(RACINE, "src/gestion/js/store-local.mjs"), "utf8").match(/"(gestion-zwald-demo-v\d+)"/)[1];
const HOTE = new URL(fs.readFileSync(path.join(RACINE, "src/gestion/js/config.mjs"), "utf8").match(/SUPABASE_URL: "([^"]+)"/)[1]).host;
let rates = 0;
const dit = (ok, texte) => (console.log(ok ? "ok   " : "RATÉ ", texte), ok || rates++);

let base = null;
const serveur = await demarrer({ racine: RACINE, ligne: { ms: 5, descendant: 1e8, montant: 1e8 }, base: (...a) => base(...a) });
const origine = `https://localhost:${serveur.site}`;
const nav = await lancer({ racine: RACINE, spki: serveur.spki, hoteBase: HOTE, portBase: serveur.base });
const pret = (p) => p.waitForFunction(() => performance.getEntriesByName("gestion-pret").length > 0, null, { timeout: 60_000 });
const aller = async (p, hash) => {
  await p.evaluate((h) => (location.hash = h), hash);
  await p.waitForFunction((h) => { const x = document.querySelector("#principal > *"); return x && !x.classList.contains("squelette") && location.hash.startsWith(h); }, hash, { timeout: 20_000 });
  await p.waitForTimeout(300);
};
const entreprise = (p, id) => p.evaluate((i) => { const s = document.querySelector("#entite-menu"); s.value = i; s.dispatchEvent(new Event("change")); }, id).then(() => p.waitForTimeout(400));

for (const [nom, appareil] of [["téléphone", TELEPHONE], ["ordinateur", ORDINATEUR]]) {
  const ctx = await nav.newContext(appareil);
  const p = await ctx.newPage();
  const erreurs = [];
  p.on("pageerror", (e) => erreurs.push(e.message));
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && erreurs.push(m.text().slice(0, 160)));
  await p.goto(`${origine}/gestion/?demo`);
  await pret(p);
  const semees = await p.evaluate(grossir, { cle: CLE });
  await p.reload();
  await pret(p);
  const entites = await p.evaluate(() => [...document.querySelectorAll("#entite-menu option")].map((o) => o.value));
  let n = 0;
  for (const e of entites) {
    await entreprise(p, e);
    for (const h of await p.evaluate(() => [...document.querySelectorAll(".menu .lien-ecran")].map((a) => a.getAttribute("href")))) {
      await aller(p, h);
      if (/n'a pas pu s'afficher|Une erreur est survenue/.test(await p.evaluate(() => document.body.innerText))) dit(false, `${nom} ${h}`);
      n++;
    }
  }
  dit(n > 50, `${nom} : ${n} écrans ouverts dans ${entites.length} entreprises`);
  dit(!erreurs.length, `${nom} : aucune erreur ${erreurs.slice(0, 3).join(" | ")}`);

  await entreprise(p, entites[1]);
  await aller(p, "#/demandes");
  await p.evaluate(() => [...document.querySelectorAll("#principal button")].find((b) => /^(Confirmer|Créer le dossier)$/.test(b.textContent.trim())).click());
  dit(await p.waitForSelector(".modal", { timeout: 10_000 }).then(() => true, () => false), `${nom} : « Confirmer » une demande du site ouvre sa fenêtre`);
  await p.reload();
  await pret(p);

  await aller(p, `#/dossier/${semees.dossier}`);
  await p.evaluate(() => [...document.querySelectorAll("#principal button")].find((b) => /^Ajouter/.test(b.textContent.trim()) && /service/i.test(b.textContent)).click());
  dit(await p.waitForSelector(".modal", { timeout: 10_000 }).then(() => true, () => false), `${nom} : « Ajouter » un service à un dossier ouvre le catalogue`);
  await p.reload();
  await pret(p);

  const largeur = async (w) => (await p.setViewportSize({ width: w, height: 800 }), await p.waitForTimeout(400));
  await largeur(390);
  await aller(p, "#/admin");
  const fermes = () => p.evaluate(() => [...document.querySelectorAll(".repli-corps")].filter((x) => x.hidden).length);
  const replis = [await fermes()];
  for (const w of [900, 390]) (await largeur(w), replis.push(await fermes()));
  dit(replis[0] > 0 && replis[1] === 0 && replis[2] === replis[0], `${nom} : sections repliées à 390, 900 puis 390 px : ${replis.join(", ")}`);
  await aller(p, `#/dossier/${semees.dossier}`);
  const paiement = () => p.evaluate(() => document.querySelector(".zone-paiement").hidden);
  const etroit = await paiement();
  await largeur(900);
  dit(etroit && !(await paiement()), `${nom} : le formulaire de paiement d'un dossier suit la largeur`);

  await aller(p, "#/reglages");
  await aller(p, "#/");
  await aller(p, "#/reglages");
  const retenu = () => p.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  const avant = await retenu();
  await p.locator("#principal input:not([type=search]):not([type=color]):visible").first().fill("Nom modifié");
  dit(!avant && (await retenu()), `${nom} : fermer la page ne retient que des réglages modifiés`);

  // Mémoire : deux visites, ramasse-miettes, quatre visites de plus : le nombre d'éléments ne monte pas.
  await p.reload();
  await pret(p);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Performance.enable");
  const noeuds = async () => {
    await p.waitForTimeout(600);
    for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "Nodes").value;
  };
  for (const h of ["#/reglages", "#/admin", `#/dossier/${semees.dossier}`, "#/clients", "#/banque"]) {
    const visites = async (k) => { for (let i = 0; i < k; i++) (await aller(p, h), await aller(p, "#/")); };
    await visites(2);
    const a = await noeuds();
    await visites(4);
    const b = await noeuds();
    dit(b - a < 400, `${nom} : ${h.split("/")[1]} quitté sort de la mémoire (${a} puis ${b} éléments)`);
  }
  await ctx.close();
}

// L'accueil dont le fichier n'arrive pas : une coupure passagère ne se voit pas, une coupure qui dure propose de recharger.
for (const [nom, pannes] of [["une fois", 1], ["tout le temps", Infinity]]) {
  const ctx = await nav.newContext({ ...TELEPHONE, serviceWorkers: "block" });
  const p = await ctx.newPage();
  let n = 0;
  await p.route(/\/b\/dashboard-.*\.js$/, (r) => (n++ < pannes ? r.abort("connectionreset") : r.continue()));
  await p.goto(`${origine}/gestion/?demo`);
  const issue = await p.waitForFunction(() => {
    const x = document.querySelector("#principal > *");
    if (!x || x.classList.contains("squelette")) return null;
    return x.dataset.route === "tableau" && !x.classList.contains("vide") ? "accueil" : [...x.querySelectorAll("button")].some((b) => b.textContent === "Recharger") ? "recharger" : null;
  }, null, { timeout: 30_000 }).then((h) => h.jsonValue(), () => "rien");
  dit(issue === (pannes === 1 ? "accueil" : "recharger"), `accueil coupé ${nom} : ${issue} après ${n} essai(s)`);
  await ctx.close();
}

// Base simulée : 1 200 conversations, la recherche, une ancienne modifiée ailleurs, une ancienne ouverte.
{
  let ctx = await nav.newContext(TELEPHONE);
  let p = await ctx.newPage();
  await p.goto(`${origine}/gestion/?demo`);
  await pret(p);
  const semees = await p.evaluate(grossir, { cle: CLE, conversations: 1200 });
  const donnees = JSON.parse(await p.evaluate((k) => localStorage.getItem(k), CLE));
  await ctx.close();
  const moi = donnees.profils.find((x) => x.super_admin);
  let simple = baseFactice(donnees, { utilisateur: moi });
  base = (url, req, corps) => {
    const depuis = url.pathname.endsWith("/whatsapp_conversations") && url.searchParams.get("updated_at");
    return depuis ? { donnees: donnees.whatsapp_conversations.filter((c) => Date.parse(c.updated_at) >= Date.parse(depuis.slice(4))).slice(0, 500) } : simple(url, req, corps);
  };
  const jeton = ["e30", Buffer.from(JSON.stringify({ sub: moi.user_id, exp: 4e9 })).toString("base64url"), "x"].join(".");
  const session = { access_token: jeton, refresh_token: "x", token_type: "bearer", expires_in: 1e6, expires_at: 4e9, user: { id: moi.user_id, email: moi.email } };
  const stockage = { [`sb-${HOTE.split(".")[0]}-auth-token`]: JSON.stringify(session), "gestion-zwald-entite": semees.entite, "gestion-langue": "fr" };
  ctx = await nav.newContext({ ...TELEPHONE, storageState: { cookies: [], origins: [{ origin: origine, localStorage: Object.entries(stockage).map(([name, value]) => ({ name, value })) }] } });
  p = await ctx.newPage();
  const erreurs = [];
  p.on("pageerror", (e) => erreurs.push(e.message));
  await p.goto(`${origine}/gestion/#/whatsapp`);
  await pret(p);
  const total = donnees.whatsapp_conversations.length;
  const vues = () => p.evaluate(() => new Set([...document.querySelectorAll(".wa-conversations li")].map((x) => x.dataset.conv).filter(Boolean)).size);
  await p.waitForFunction((t) => document.querySelectorAll(".wa-conversations li").length >= t, total, { timeout: 20_000 }).catch(() => {});
  dit((await vues()) === total, `WhatsApp : ${await vues()} conversations dans la liste sur ${total}`);
  const champ = p.locator("#principal input[type=search]");
  await champ.fill("Contact 1150");
  await p.waitForTimeout(900);
  dit(/Contact 1150/.test(await p.evaluate(() => document.querySelector("#principal").innerText)), "WhatsApp : la recherche trouve une conversation au-delà des 500");
  const ancienne = donnees.whatsapp_conversations.find((c) => c.nom === "Contact 1100");
  Object.assign(ancienne, { nom: "Contact renommé", updated_at: new Date().toISOString() });
  simple = baseFactice(donnees, { utilisateur: moi });
  await champ.fill("");
  await p.waitForTimeout(8000);
  dit(/Contact renommé/.test(await p.evaluate(() => document.querySelector("#principal").textContent)), "WhatsApp : une ancienne conversation modifiée ailleurs se met à jour");
  await p.evaluate((id) => (location.hash = `#/whatsapp?c=${id}`), ancienne.id);
  await p.waitForTimeout(1500);
  dit(await p.evaluate((id) => (document.querySelector("#principal > .wa") || { dataset: {} }).dataset.conversation === id, ancienne.id), "WhatsApp : une ancienne conversation s'ouvre");
  dit(!erreurs.length, `WhatsApp : aucune erreur ${erreurs.slice(0, 3).join(" | ")}`);
  await ctx.close();
}
await nav.close();
serveur.arreter();
console.log(rates ? `${rates} contrôle(s) raté(s)` : "Tout passe.");
process.exit(rates ? 1 : 0);
