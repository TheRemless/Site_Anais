// Banc de mesure de Gestion (02.12.2026) : mesurer avant et après, sur le site construit, avec des données inventées.
//   npm run build && node scripts/perf-gestion/banc.mjs [--passages 3] [--sortie mesure.json] [--seulement ouverture,ecrans] [--ordinateur]
//        [--cas "base simulée"] (une seule ouverture) [--ecran dossiers] (un seul écran) [--conversations 1000] (taille de la boîte WhatsApp) [--presse 700] (ouverture à froid, écran touché 700 ms après l'accueil)
//   node scripts/perf-gestion/banc.mjs --fusionner sortie.json passage1.json passage2.json …     (médiane de relevés d'un passage)
//   node scripts/perf-gestion/banc.mjs --comparer avant.json apres.json     (tableau Markdown avant et après)
// Téléphone 390 x 844, processeur ralenti quatre fois, ligne 4G lente (150 ms d'aller-retour, 1,44 Mbit/s en descente, 0,67 en montée),
// médiane des passages. `--site <dossier>` mesure un autre build que _site.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { demarrer } from "./serveur.mjs";
import { lancer, lancerProfil, TELEPHONE, ORDINATEUR } from "./navigateur.mjs";
import { grossir, baseFactice } from "./donnees.mjs";
import { tableau } from "./tableau.mjs";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (nom, defaut = null) => { const i = process.argv.indexOf(`--${nom}`); return i < 0 ? defaut : process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true; };
const CLE = fs.readFileSync(path.join(RACINE, "src/gestion/js/store-local.mjs"), "utf8").match(/"(gestion-zwald-demo-v\d+)"/)[1];
const HOTE = new URL(fs.readFileSync(path.join(RACINE, "src/gestion/js/config.mjs"), "utf8").match(/SUPABASE_URL: "([^"]+)"/)[1]).host;
const LENTE = { ms: 150, descendant: 180_000, montant: 84_000 };
const RAPIDE = { ms: 1, descendant: 1e9, montant: 1e9 };
const CPU = 4;
const mediane = (l) => { const t = l.filter((x) => typeof x === "number").sort((a, b) => a - b); return t.length ? (t[(t.length - 1) >> 1] + t[t.length >> 1]) / 2 : null; };
const arrondi = (x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x);
const medianes = (passages) => Object.fromEntries(Object.keys(passages[0]).map((k) => [k, typeof passages[0][k] === "object" && passages[0][k] ? medianes(passages.map((p) => p[k])) : arrondi(mediane(passages.map((p) => p[k])))]));

// Suivi posé avant le code de l'outil : tâches longues, décalages, images.
const SONDE = () => {
  const s = (window.__perf = { longues: [], cls: 0, fcp: null });
  const voir = (type, f) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true }); } catch {} };
  voir("longtask", (e) => s.longues.push([e.startTime, e.duration]));
  voir("layout-shift", (e) => (e.hadRecentInput ? 0 : (s.cls += e.value)));
  voir("paint", (e) => e.name === "first-paint" && (s.fcp = e.startTime));
};
const TYPE = (c) => (/\.css/.test(c) ? "css" : /\.m?js/.test(c) ? "js" : /woff2/.test(c) ? "polices" : /\.(png|jpe?g|webp|svg)/.test(c) ? "images" : "autres");
const trafic = (journal, de = 0) => {
  const l = journal.slice(de);
  const o = { js: 0, css: 0, polices: 0, images: 0, base: 0, autres: 0 };
  for (const x of l) o[x.base ? "base" : TYPE(x.chemin)] += x.octets / 1024;
  return { requetes: l.filter((x) => !x.base).length, requetesBase: l.filter((x) => x.base && !x.chemin.startsWith("OPTIONS")).length, total: Object.values(o).reduce((a, b) => a + b, 0), ...o };
};
// Calme : plus de tâche longue ni de requête depuis 500 ms. L'interactivité est la fin de la dernière tâche longue, ou l'affichage.
async function calme(page, serveur, depuis) {
  for (let n = -1, stable = 0; stable < 5; ) {
    await page.waitForTimeout(100);
    const m = serveur.journal.length + (await page.evaluate(() => window.__perf.longues.length)) * 1e6;
    stable = m === n ? stable + 1 : 0;
    n = m;
  }
  return page.evaluate((t0) => {
    const l = window.__perf.longues.filter(([t, d]) => t + d > t0);
    return { fin: l.length ? Math.max(...l.map(([t, d]) => t + d)) : 0, longue: l.length ? Math.max(...l.map((x) => x[1])) : 0, blocage: l.reduce((s, [, d]) => s + Math.max(0, d - 50), 0), cls: window.__perf.cls };
  }, depuis);
}
const ralentir = async (page) => { const c = await page.context().newCDPSession(page); await c.send("Emulation.setCPUThrottlingRate", { rate: CPU }); return c; };
// Processeur ralenti avant (ouverture mesurée avec) ou après ce qui prépare l'écran.
const ralentirApres = async (page, avant, preparer) => {
  if (avant) {
    const cdp = await ralentir(page);
    await preparer();
    return cdp;
  }
  await preparer();
  return ralentir(page);
};
const pret = (page) => page.waitForFunction(() => performance.getEntriesByName("gestion-pret").length > 0, null, { timeout: 90_000 });

async function main() {
  // Relevés d'un passage, pris en alternance sur deux versions pour partager le bruit de la machine : leur médiane en un seul relevé.
  const fusion = process.argv.indexOf("--fusionner");
  if (fusion > 0) {
    const l = process.argv.slice(fusion + 2).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    const { reglage, date, ...mesures } = l[0];
    const r = { date, reglage: { ...reglage, passages: l.length }, ...Object.fromEntries(Object.keys(mesures).map((k) => [k, medianes(l.map((x) => x[k]))])) };
    fs.writeFileSync(process.argv[fusion + 1], JSON.stringify(r, null, 1) + "\n");
    return void console.log(tableau(r));
  }
  const avantApres = process.argv.indexOf("--comparer");
  if (avantApres > 0) return void console.log(tableau(...process.argv.slice(avantApres + 1, avantApres + 3).map((f) => JSON.parse(fs.readFileSync(f, "utf8")))));
  const appareil = arg("ordinateur") ? ORDINATEUR : TELEPHONE;
  const passages = Number(arg("passages", 3));
  const parties = String(arg("seulement", "ouverture,ecrans")).split(",");
  const ligne = { ...RAPIDE };
  let base = null;
  const serveur = await demarrer({ racine: RACINE, site: path.resolve(RACINE, arg("site", "_site")), ligne, base: (...a) => base(...a) });
  const origine = `https://localhost:${serveur.site}`;
  const acces = { racine: RACINE, spki: serveur.spki, hoteBase: HOTE, portBase: serveur.base };
  const nav = await lancer(acces);
  const contexte = async (stockage, options = {}) => {
    const c = await nav.newContext({ ...appareil, serviceWorkers: "block", storageState: { cookies: [], origins: [{ origin: origine, localStorage: stockage }] }, ...options });
    await c.addInitScript(SONDE);
    return c;
  };
  const ouvrir = async (c, adresse) => { const p = await c.newPage(); p.on("pageerror", (e) => console.error("page :", e.message)); await p.goto(`${origine}/gestion/${adresse}`, { timeout: 90_000 }); return p; };

  // Semer une fois : la démo grossie sert à tous les passages, et alimente la base factice.
  let c = await contexte([]);
  let p = await ouvrir(c, "?demo");
  await pret(p);
  const semees = await p.evaluate(grossir, { cle: CLE, conversations: Number(arg("conversations", 120)) });
  const stockageDemo = await p.evaluate(() => Object.entries(localStorage).map(([name, value]) => ({ name, value })));
  await c.close();
  const donnees = JSON.parse(stockageDemo.find((x) => x.name === CLE).value);
  const moi = donnees.profils.find((x) => x.super_admin);
  const simple = donnees.profils.find((x) => donnees.membres.some((m) => m.user_id === x.user_id && (donnees.roles.find((r) => r.id === m.role_id)?.permissions || []).includes("vouchers.seul")));
  base = baseFactice(donnees, { utilisateur: moi });
  const jeton = ["e30", Buffer.from(JSON.stringify({ sub: moi.user_id, exp: 4e9 })).toString("base64url"), "x"].join(".");
  const session = { access_token: jeton, refresh_token: "x", token_type: "bearer", expires_in: 1e6, expires_at: 4e9, user: { id: moi.user_id, email: moi.email, aud: "authenticated" } };
  const stockageBase = [{ name: `sb-${HOTE.split(".")[0]}-auth-token`, value: JSON.stringify(session) }, { name: "gestion-zwald-entite", value: semees.entite }, { name: "gestion-langue", value: "fr" }];

  const resultat = { date: new Date().toISOString(), reglage: { passages, cpu: CPU, ligne: LENTE, appareil: appareil.viewport, stockageDemoKo: Math.round(semees.taille / 1024) }, ouverture: {}, ecrans: {} };

  // 1. Ouverture : à froid (aucun cache), puis à chaud (service worker installé, cache du navigateur). Avec la base factice (ce que vit l'agence) et en démo.
  async function ouverture(adresse, stockage) {
    const profil = fs.mkdtempSync(path.join(os.tmpdir(), "perf-gestion-profil-"));
    const avec = async (f) => {
      const ctx = await lancerProfil({ ...acces, profil, appareil });
      try {
        return await f(ctx);
      } finally {
        await ctx.close();
      }
    };
    // Le profil reçoit sa session et ses données sur une page vide de la même origine, sans toucher au serveur.
    await avec(async (ctx) => {
      const page = ctx.pages()[0] || (await ctx.newPage());
      await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
      await page.goto(`${origine}/gestion/vide`);
      await page.evaluate((l) => l.forEach(({ name, value }) => localStorage.setItem(name, value)), stockage);
    });
    const un = (apres) => avec(async (ctx) => {
      await ctx.addInitScript(SONDE);
      Object.assign(ligne, LENTE);
      const de = serveur.journal.length;
      const page = ctx.pages()[0] || (await ctx.newPage());
      const erreurs = [];
      page.on("console", (m) => m.type() === "error" && erreurs.push(m.text()));
      await ralentir(page);
      await page.goto(`${origine}/gestion/${adresse}`, { timeout: 90_000, waitUntil: "commit" });
      await pret(page).catch((e) => { throw new Error(`${e.message}\n${erreurs.slice(0, 20).join("\n")}`); });
      const t = await page.evaluate(() => ({ pret: performance.getEntriesByName("gestion-pret")[0].startTime, fcp: window.__perf.fcp }));
      // Compté jusqu'à l'affichage : ce qui part ensuite (service worker, version) n'a pas fait attendre.
      const r = trafic(serveur.journal, de);
      const q = await calme(page, serveur, 0);
      if (apres) await apres(page);
      return { premierePeinture: t.fcp, affichageUtile: t.pret, interactif: Math.max(t.pret, q.fin), tacheLongue: q.longue, blocage: q.blocage, cls: q.cls, ...r };
    });
    const froid = await un(async (page) => {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await calme(page, serveur, 0);
      await page.waitForTimeout(2000);
    });
    const chaud = await un();
    fs.rmSync(profil, { recursive: true, force: true });
    return { froid, chaud };
  }
  if (parties.includes("ouverture")) {
    const cas = { "Agence (base simulée)": ["", stockageBase], "Agence, interface en anglais": ["", stockageBase.map((x) => (x.name === "gestion-langue" ? { ...x, value: "en" } : x))], "Démo": ["?demo", stockageDemo] };
    for (const [nom, a] of Object.entries(cas).filter(([x]) => !arg("cas") || x.includes(arg("cas")))) {
      const l = [];
      for (let i = 0; i < passages; i++) l.push(await ouverture(...a));
      for (const k of ["froid", "chaud"]) resultat.ouverture[`${nom}, ${k === "froid" ? "à froid" : "à chaud"}`] = medianes(l.map((x) => x[k]));
      console.error(`ouverture ${nom} : fait`);
    }
  }

  // 2. Chaque écran, ouvert depuis l'accueil dans un navigateur neuf (son code n'est pas encore là), puis rouvert une seconde fois.
  const ECRANS = [
    { nom: "Accueil", hash: "#/", depart: "#/clients", pret: "h1" },
    { nom: "WhatsApp, liste", hash: "#/whatsapp", pret: ".wa-conversations li" },
    { nom: "WhatsApp, conversation de 400 messages", hash: `#/whatsapp?c=${semees.longue}`, pret: ".wa-bulle" },
    { nom: "Assistant", hash: "#/agent", pret: "h1" },
    { nom: "Dossiers (500)", hash: "#/dossiers", pret: "main a[href^='#/dossier/']", defile: true, recherche: "input[type=search]" },
    { nom: "Un dossier", hash: `#/dossier/${semees.dossier}`, pret: "h1" },
    { nom: "Clients (500)", hash: "#/clients", pret: "main a[href^='#/client/']", defile: true, recherche: "input[type=search]" },
    { nom: "Réservations", hash: "#/reservations", pret: "h1" },
    { nom: "Tâches", hash: "#/taches", pret: "h1" },
    { nom: "Statistiques", hash: "#/analyses", pret: "h1" },
    { nom: "Banque", hash: "#/banque", pret: "h1" },
    { nom: "Réglages", hash: "#/reglages", pret: "h1" },
    { nom: "Administration", hash: "#/admin", pret: "h1" },
    { nom: "Voucher (écran de l'assistante)", utilisateur: simple && simple.user_id, entite: donnees.entites.find((x) => x.slug === "taxi").id, pret: ".coque-simple #principal > *" },
  ];
  const aller = (page, e) => page.evaluate(async ({ hash, pret: sel, utilisateur, entite }) => {
    const p = window.__perf;
    p.cls = 0;
    p.longues.length = 0;
    // Le doigt se pose sur le lien du menu, et le clic part 100 ms après.
    const lien = !utilisateur && document.querySelector(`.menu a[href="${hash}"]`);
    if (lien) {
      lien.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      await new Promise((r) => setTimeout(r, 100));
    }
    const t0 = performance.now();
    if (utilisateur) {
      localStorage.setItem("gestion-zwald-entite", entite);
      const s = document.getElementById("demo-utilisateur");
      s.value = utilisateur;
      s.dispatchEvent(new Event("change"));
    } else location.hash = hash;
    const ici = () => {
      const x = document.querySelector("#principal > *");
      return x && (utilisateur || location.hash.startsWith(hash)) && !x.classList.contains("squelette") && x !== window.__avant && document.querySelector(sel);
    };
    while (!ici()) {
      if (performance.now() - t0 > 60000) throw new Error(`écran jamais affiché : ${hash || "voucher"}`);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    return { t0, utile: performance.now() - t0 };
  }, e);
  const noter = (page) => page.evaluate(() => void (window.__avant = document.querySelector("#principal > *")));
  async function ecran(e) {
    // `--presse 700` : l'outil s'ouvre à froid sur la ligne lente et l'écran est touché 700 ms après l'accueil. Sans l'option, la personne a lu
    // l'accueil : les écrans de tous les jours ont eu le temps d'arriver.
    const presse = arg("presse") ? Number(arg("presse")) || 0 : null;
    Object.assign(ligne, presse === null ? RAPIDE : LENTE);
    const ctx = await contexte(stockageDemo);
    const page = presse === null ? await ouvrir(ctx, `?demo${e.depart || "#/"}`) : await ctx.newPage();
    const cdp = await ralentirApres(page, presse !== null, async () => {
      if (presse !== null) await page.goto(`${origine}/gestion/?demo${e.depart || "#/"}`, { timeout: 90_000, waitUntil: "commit" });
      await pret(page);
      if (presse === null) (await calme(page, serveur, 0), await page.waitForTimeout(3000), await calme(page, serveur, 0));
      else await page.waitForTimeout(presse);
    });
    Object.assign(ligne, LENTE);
    const de = serveur.journal.length;
    await noter(page);
    const a = await aller(page, e);
    const q = await calme(page, serveur, a.t0);
    const r = { affichageUtile: a.utile, interactif: Math.max(a.utile, q.fin - a.t0), tacheLongue: q.longue, blocage: q.blocage, cls: q.cls, ...trafic(serveur.journal, de) };
    r.noeuds = await page.evaluate(() => document.querySelectorAll("#principal *").length);
    if (e.defile) {
      // Les listes s'affichent par 50 : on les déplie jusqu'au bout (500 lignes), et on note la plus longue pause d'un « Afficher plus ».
      r.deplier = await page.evaluate(async () => {
        let pire = 0;
        for (let b; (b = [...document.querySelectorAll("#principal button")].find((x) => /^Afficher (plus|\d+ de plus)/.test(x.textContent) && x.offsetParent)); ) {
          const t0 = performance.now();
          b.click();
          await new Promise((f) => requestAnimationFrame(() => setTimeout(f)));
          pire = Math.max(pire, performance.now() - t0);
        }
        window.scrollTo(0, 0);
        return pire;
      });
      r.noeudsDeplies = await page.evaluate(() => document.querySelectorAll("#principal *").length);
      // Défilement au doigt, 6 000 px : images par seconde et plus long écart entre deux images.
      await page.evaluate(() => { window.__images = []; const f = (t) => (window.__images.push(t), window.__suivre && requestAnimationFrame(f)); window.__suivre = true; requestAnimationFrame(f); });
      await cdp.send("Input.synthesizeScrollGesture", { x: 195, y: 500, yDistance: -6000, speed: 3000, gestureSourceType: "touch" });
      const d = await page.evaluate(() => { window.__suivre = false; const l = window.__images; const ecarts = l.slice(1).map((t, i) => t - l[i]); return { ips: ((l.length - 1) * 1000) / (l.at(-1) - l[0]), ecartMax: Math.max(...ecarts), y: window.scrollY }; });
      Object.assign(r, { ips: d.ips, imageMax: d.ecartMax, defilePx: d.y });
    }
    if (e.recherche) {
      // Frappe : temps de traitement de chaque lettre, mesuré de l'événement à l'image suivante.
      await page.evaluate(() => window.scrollTo(0, 0));
      r.frappe = await page.evaluate(async (sel) => {
        const x = document.querySelector(`#principal ${sel}`);
        const t = [];
        for (const mot of ["k", "ke", "kel", "kell", "kel", "ke", "k", ""]) {
          const t0 = performance.now();
          x.value = mot;
          x.dispatchEvent(new Event("input", { bubbles: true }));
          await new Promise((f) => requestAnimationFrame(() => setTimeout(f)));
          t.push(performance.now() - t0);
          await new Promise((f) => setTimeout(f, 250));
        }
        return Math.max(...t);
      }, e.recherche);
    }
    if (!e.utilisateur) {
      await noter(page);
      await aller(page, { hash: e.depart || "#/", pret: "h1, .vide" });
      await calme(page, serveur, 0);
      await noter(page);
      const b = await aller(page, e);
      const q2 = await calme(page, serveur, b.t0);
      Object.assign(r, { revisite: b.utile, revisiteLongue: q2.longue });
    }
    await ctx.close();
    return r;
  }
  if (parties.includes("ecrans")) {
    const seuls = arg("ecran");
    for (const e of ECRANS.filter((x) => !seuls || x.nom.toLowerCase().includes(String(seuls).toLowerCase()))) {
      const l = [];
      for (let i = 0; i < passages; i++) l.push(await ecran(e));
      resultat.ecrans[e.nom] = medianes(l);
      console.error(`écran ${e.nom} : ${Math.round(resultat.ecrans[e.nom].affichageUtile)} ms`);
    }
    // 3. Dix changements d'écran : mémoire, nœuds et écouteurs vivants après ramasse-miettes.
    Object.assign(ligne, RAPIDE);
    const tours = [];
    for (let i = 0; i < passages; i++) {
      const ctx = await contexte(stockageDemo);
      const page = await ouvrir(ctx, "?demo");
      await pret(page);
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Performance.enable");
      const etat = async () => {
        await calme(page, serveur, 0);
        for (let k = 0; k < 3; k++) await cdp.send("HeapProfiler.collectGarbage");
        const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
        return { tasMo: m.JSHeapUsedSize / 1048576, noeuds: m.Nodes, ecouteurs: m.JSEventListeners };
      };
      const dix = async () => { for (const k of [1, 3, 4, 6, 7, 8, 9, 10, 11, 0]) { await noter(page); await aller(page, ECRANS[k]); } };
      const r = { depart: await etat() };
      await dix();
      r.apres10 = await etat();
      await dix();
      r.apres20 = await etat();
      await ctx.close();
      tours.push(r);
    }
    resultat.memoire = medianes(tours);
  }
  await nav.close();
  serveur.arreter();
  const sortie = arg("sortie");
  if (sortie) fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1) + "\n");
  console.log(tableau(resultat));
  process.exit(0);
}
main().catch((e) => (console.error(e), process.exit(1)));
