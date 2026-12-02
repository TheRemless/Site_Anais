// Construit l'outil puis le sert en local, avec la politique de sécurité du contenu de netlify.toml : un script ou une adresse qu'elle
// bloquerait en ligne échoue ici aussi.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { RACINE, SITE, toutConstruire } from "./construire.mjs";

const PORT = Number(process.env.PORT_ESSAIS || 8497);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" };
const csp = fs.readFileSync(path.join(RACINE, "netlify.toml"), "utf8").match(/for = "\/gestion\/\*"[\s\S]*?Content-Security-Policy = "([^"]+)"/);
if (!csp) throw new Error("netlify.toml : politique de sécurité de /gestion/* introuvable");

await toutConstruire();
http
  .createServer((req, res) => {
    const chemin = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let f = path.join(SITE, path.normalize(chemin));
    if (f.startsWith(SITE) && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    // Les images du site public que la démo cite (logos des entreprises) : recopiées telles quelles par Eleventy.
    if (/^\/images\//.test(chemin) && !chemin.includes("..")) f = path.join(RACINE, "src", path.normalize(chemin));
    if (!(f.startsWith(SITE) || f.startsWith(path.join(RACINE, "src/images"))) || !fs.existsSync(f)) return void res.writeHead(404).end("absent");
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Content-Security-Policy": csp[1], "Cache-Control": f.includes(`${path.sep}b${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache" });
    fs.createReadStream(f).pipe(res);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Gestion servie sur http://127.0.0.1:${PORT}/gestion/?demo`));
