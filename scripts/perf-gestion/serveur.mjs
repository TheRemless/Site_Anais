// Serveur du banc de mesure de Gestion (02.12.2026) : le site construit (_site) servi comme Netlify le sert (HTTP/2, brotli, en-têtes de
// netlify.toml) derrière une ligne « 4G lente » simulée au niveau TCP, et une base Supabase factice (données inventées de la démo).
// La ligne est simulée dans un relais TCP et pas par les outils du navigateur : ceux-ci ne ralentissent pas les requêtes du service worker.
// Rien ne sort de la machine.
import http2 from "node:http2";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, X509Certificate } from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".mjs": "application/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };
const COMPRESSES = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg"]);

function certificat() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "perf-gestion-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", path.join(d, "k.pem"), "-out", path.join(d, "c.pem")], { stdio: "ignore" });
  const r = { key: fs.readFileSync(path.join(d, "k.pem")), cert: fs.readFileSync(path.join(d, "c.pem")) };
  fs.rmSync(d, { recursive: true, force: true });
  // Empreinte de la clé publique : le navigateur du banc fait confiance à cette clé seule. Avec une erreur de certificat ignorée, Chromium ne
  // garde rien dans son cache HTTP et les mesures à chaud seraient fausses.
  r.spki = createHash("sha256").update(new X509Certificate(r.cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  return r;
}

// Les blocs [[headers]] de netlify.toml qui concernent /gestion/ : les mesures à chaud dépendent d'eux.
function entetesNetlify(racine) {
  const toml = fs.readFileSync(path.join(racine, "netlify.toml"), "utf8");
  return toml.split("[[headers]]").slice(1).map((b) => ({ motif: (b.match(/for = "([^"]+)"/) || [])[1], cache: (b.match(/^\s*Cache-Control = "([^"]+)"/m) || [])[1], csp: (b.match(/^\s*Content-Security-Policy = "([^"]+)"/m) || [])[1] })).filter((x) => x.motif);
}
const correspond = (motif, p) => (motif.endsWith("*") ? p.startsWith(motif.slice(0, -1)) : p === motif);

// Relais TCP (`r` est relu à chaque paquet : le banc passe de rapide à lente en cours de route) : `ms` d'aller-retour (moitié par sens), débits en octets par seconde, partagés par toutes les connexions comme sur un téléphone.
function relais(portCible, r, ouvertes) {
  const bas = { libre: 0, debit: () => r.descendant };
  const haut = { libre: 0, debit: () => r.montant };
  // File stricte par sens : une minuterie par paquet les remettrait dans le désordre.
  const tuyau = (de, vers, l) => {
    const file = [];
    let attente = null;
    let enFile = 0;
    let fini = false;
    const vider = () => {
      attente = null;
      const t = performance.now();
      while (file.length && file[0].du <= t) {
        const { part } = file.shift();
        enFile -= part.length;
        if (!vers.destroyed) vers.write(part);
      }
      if (enFile < 32768) de.resume();
      if (file.length) attente = setTimeout(vider, Math.max(0, file[0].du - performance.now()));
      else if (fini) vers.end();
    };
    de.on("data", (bloc) => {
      for (let i = 0; i < bloc.length; i += 1460) {
        const part = bloc.subarray(i, i + 1460);
        l.libre = Math.max(l.libre, performance.now()) + (part.length / l.debit()) * 1000;
        enFile += part.length;
        file.push({ part, du: l.libre + r.ms / 2 });
      }
      if (!attente) attente = setTimeout(vider, Math.max(0, file[0].du - performance.now()));
      if (enFile >= 65536) de.pause();
    });
    const fin = () => ((fini = true), attente || vider());
    de.on("end", fin).on("error", fin).on("close", fin);
  };
  return net.createServer((client) => {
    // L'établissement TCP coûte un aller-retour avant le premier octet utile.
    client.pause();
    ouvertes.add(client);
    client.on("close", () => ouvertes.delete(client));
    setTimeout(() => {
      const amont = net.connect(portCible, "127.0.0.1");
      client.setNoDelay(true);
      amont.setNoDelay(true);
      tuyau(client, amont, haut);
      tuyau(amont, client, bas);
      client.resume();
    }, r.ms);
  });
}

const ecouter = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));

export async function demarrer({ racine, site = path.join(racine, "_site"), ligne = { ms: 150, descendant: 180_000, montant: 84_000 }, base = null }) {
  const tls = { ...certificat(), allowHTTP1: true };
  const entetes = entetesNetlify(racine);
  const memo = new Map();
  const journal = [];
  const repondre = (req, res, statut, tetes, corps) => {
    let sortie = corps;
    if (corps.length > 300 && tetes.compresse && /\bbr\b/.test(req.headers["accept-encoding"] || "")) {
      const cle = tetes.cle || null;
      sortie = (cle && memo.get(cle)) || zlib.brotliCompressSync(corps, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
      if (cle) memo.set(cle, sortie);
      tetes["content-encoding"] = "br";
    }
    const { compresse, cle, ...propres } = tetes;
    propres["content-length"] = sortie.length;
    journal.push({ chemin: req.url, octets: sortie.length, brut: corps.length, t: performance.now(), base: tetes.base === true });
    delete propres.base;
    res.writeHead(statut, propres);
    res.end(req.method === "HEAD" ? undefined : sortie);
  };
  const statique = http2.createSecureServer(tls, (req, res) => {
    const p = decodeURIComponent(new URL(req.url, "https://x").pathname);
    let f = path.join(site, p);
    if (!f.startsWith(site)) return void res.writeHead(403).end();
    if (p.endsWith("/")) f = path.join(f, "index.html");
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return repondre(req, res, 404, { "content-type": "text/plain" }, Buffer.from("absent"));
    const ext = path.extname(f);
    const etag = `"${fs.statSync(f).size}-${Math.round(fs.statSync(f).mtimeMs)}"`;
    const t = { "content-type": TYPES[ext] || "application/octet-stream", etag, "cache-control": "public, max-age=0, must-revalidate", compresse: COMPRESSES.has(ext), cle: f };
    for (const e of entetes) if (correspond(e.motif, p)) {
      if (e.cache) t["cache-control"] = e.cache;
      if (e.csp) t["content-security-policy"] = e.csp;
    }
    if (req.headers["if-none-match"] === etag) return (journal.push({ chemin: req.url, octets: 0, brut: 0, t: performance.now() }), void res.writeHead(304, { etag, "cache-control": t["cache-control"] }).end());
    repondre(req, res, 200, t, fs.readFileSync(f));
  });
  const serveurs = [statique];
  const ouvertes = new Set();
  const portSite = await ecouter(statique);
  const rSite = relais(portSite, ligne, ouvertes);
  serveurs.push(rSite);
  const r = { site: await ecouter(rSite), journal, spki: tls.spki };
  if (base) {
    const b = http2.createSecureServer(tls, (req, res) => {
      const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-headers": req.headers["access-control-request-headers"] || "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range", "access-control-max-age": "3600" };
      if (req.method === "OPTIONS") return (journal.push({ chemin: `OPTIONS ${req.url}`, octets: 0, brut: 0, t: performance.now(), base: true }), void res.writeHead(204, cors).end());
      const corps = [];
      req.on("data", (c) => corps.push(c)).on("end", () => {
        const { statut = 200, donnees = null, tetes = {} } = base(new URL(req.url, "https://x"), req, Buffer.concat(corps).toString());
        // Temps de calcul d'une requête simple côté base.
        setTimeout(() => repondre(req, res, statut, { ...cors, "content-type": "application/json; charset=utf-8", compresse: true, base: true, ...tetes }, Buffer.from(JSON.stringify(donnees))), 25);
      });
    });
    const rBase = relais(await ecouter(b), ligne, ouvertes);
    serveurs.push(b, rBase);
    r.base = await ecouter(rBase);
  }
  // Rouvrir l'outil plus tard : les connexions d'avant n'existent plus, tout se renégocie.
  r.couper = () => ouvertes.forEach((c) => c.destroy());
  r.arreter = () => serveurs.forEach((s) => (s.close(), s.closeAllConnections && s.closeAllConnections()));
  return r;
}
