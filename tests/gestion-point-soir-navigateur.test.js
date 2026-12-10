// tests/gestion-point-soir-navigateur.test.js : le Point du soir joué dans un vrai navigateur (Chrome sans fenêtre), une soirée fictive posée dans la
// démo, un scénario par transition de la machine d'états d'un envoi (voir la description de la PR 449). Rien n'est envoyé : la démo range tout dans
// son stockage local. Sans Chrome sur la machine (CHROME_BIN ou un emplacement usuel), les tests sont ignorés avec la raison ; la CI en a un.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { execFile } = require("node:child_process");

const RACINE = path.join(__dirname, "..");
const CHROMES = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
const chrome = CHROMES.find((c) => fs.existsSync(c));
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/json" };
const SPECIAUX = { "/gestion/_seed.js": "tests/navigateur/soiree-type.js", "/gestion/_rejeu.js": "tests/navigateur/point-soir-rejeu.js", "/harnais.html": "tests/navigateur/harnais.html" };

// Horloge figée (07.12.2026) : les scénarios supposent une soirée. Sans cela, la CI lancée de minuit à 6 h à Bangkok (machine en UTC, donc encore la
// veille pour soiree-type.js) voyait la matinée qui commence et échouait (incertain2, deuxonglets, envoyeailleurs à 01:08). À 18:00 à Bangkok, il est
// 11:00 UTC : le même jour sur toute machine de UTC-11 à UTC+12. La page démarre donc chaque fois au jour de Bangkok de l'horloge réelle, à
// POINT_SOIR_HEURE (18:00 par défaut), puis le temps avance normalement. POINT_SOIR_REEL (instant ISO) simule l'horloge réelle pour vérifier
// qu'aucune heure de lancement ne change le résultat. Bangkok n'a pas d'heure d'été : +07:00 fixe.
function decalageHorloge(reel = process.env.POINT_SOIR_REEL, heure = process.env.POINT_SOIR_HEURE || "18:00") {
  const maintenant = reel ? Date.parse(reel) : Date.now();
  const jour = new Date(maintenant + 7 * 3600e3).toISOString().slice(0, 10);
  return Date.parse(`${jour}T${heure}:00+07:00`) - Date.now();
}
// Posé en tête de /gestion/index.html avant tout module : `new Date()` sans argument et `Date.now()` lisent l'horloge décalée, le reste de Date est
// intact (Proxy : instanceof, Date.parse, Date.UTC inchangés). Le décalage est fixe : l'heure ne recule pas entre deux chargements du cadre.
function scriptHorloge(decalage) {
  return `(() => { const R = Date, reel = R.now.bind(R), maintenant = () => reel() + ${decalage};
  R.now = maintenant;
  globalThis.Date = new Proxy(R, { construct: (t, a, n) => Reflect.construct(t, a.length ? a : [maintenant()], n), apply: () => new R(maintenant()).toString() }); })();`;
}

function serveur() {
  const horloge = scriptHorloge(decalageHorloge());
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const url = new URL(req.url, "http://x").pathname;
      if (url === "/gestion/_horloge.js") return res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }).end(horloge);
      if (url === "/gestion/index.html") {
        const html = fs.readFileSync(path.join(RACINE, "src/gestion/index.html"), "utf8").replace("<head>", '<head>\n<script src="/gestion/_horloge.js"></script>');
        return res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store" }).end(html);
      }
      const f = SPECIAUX[url] ? path.join(RACINE, SPECIAUX[url]) : path.join(RACINE, "src", path.normalize(decodeURIComponent(url)));
      if (!f.startsWith(RACINE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end("404");
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => ok(s));
  });
}

function jouer(port, scenario) {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), "soir-"));
  return new Promise((ok, ko) => {
    execFile(chrome, ["--headless", "--disable-gpu", "--no-sandbox", `--user-data-dir=${profil}`, "--window-size=420,900", "--virtual-time-budget=240000", "--dump-dom", `http://127.0.0.1:${port}/harnais.html?s=${scenario}`], { timeout: 90000, maxBuffer: 20 * 1024 * 1024 }, (err, out) => {
      fs.rmSync(profil, { recursive: true, force: true });
      if (err) return ko(err);
      const m = /id="resultat">([^<]*)</.exec(out);
      if (!m) return ko(new Error("pas de résultat"));
      const texte = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      if (!texte.startsWith("RESULTAT:")) return ko(new Error(texte));
      ok(JSON.parse(texte.slice(9)));
    });
  });
}

// Chaque scénario est une transition de la machine d'états d'un envoi : à envoyer → ouvert → confirmé / « Non, pas envoyé » ; refusé net → sortie ;
// incertain ; déjà parti ailleurs ; annulé ; renvoi.
const SCENARIOS = ["relecture", "guidee", "panne", "coexistence", "incertain", "incertain2", "deuxonglets", "envoyeailleurs", "annule", "renvoi", "tournees", "echap"];
// En CI (variable CI posée), un Chrome absent fait échouer les tests au lieu de les ignorer (R449-35) : ils ne sont pas rendus muets par un poste mal outillé.
test("navigateur : Chrome est présent en CI", { skip: process.env.CI ? false : "hors CI, Chrome facultatif" }, () => {
  assert.ok(chrome, "Chrome introuvable : poser CHROME_BIN ou l'installer sur le poste de CI");
});

for (const s of SCENARIOS) {
  test(`navigateur : ${s}`, { skip: chrome ? false : "Chrome introuvable (CHROME_BIN)" }, async () => {
    const srv = await serveur();
    try {
      const sortie = await jouer(srv.address().port, s);
      assert.ok(sortie.length > 0, "aucune vérification jouée");
      const rates = sortie.filter((x) => !x.ok);
      assert.deepEqual(rates, [], JSON.stringify(rates));
    } finally {
      srv.close();
    }
  });
}
