// Navigateur du banc de mesure : Chromium sans interface, émulation téléphone. Playwright n'est pas une dépendance du dépôt, on le cherche comme
// scripts/gestion-images-demarrage.mjs : PLAYWRIGHT_DIR (dossier node_modules), puis node_modules, puis le cache npx.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

function chargerPlaywright(racine) {
  const dossiers = [process.env.PLAYWRIGHT_DIR, path.join(racine, "node_modules")].filter(Boolean);
  const npx = path.join(os.homedir(), ".npm/_npx");
  if (fs.existsSync(npx)) for (const d of fs.readdirSync(npx)) dossiers.push(path.join(npx, d, "node_modules"));
  const trouves = dossiers.filter((d) => fs.existsSync(path.join(d, "playwright-core")));
  if (!trouves.length) throw new Error("Playwright introuvable : npx playwright install chromium, ou PLAYWRIGHT_DIR=<dossier node_modules>");
  return createRequire(path.join(trouves.at(-1), "/"))("playwright-core");
}
// Le Chromium que cette version de Playwright attend, sinon le plus récent du cache, sinon CHROMIUM_PATH.
function executable(chromium) {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
  const cache = process.platform === "darwin" ? path.join(os.homedir(), "Library/Caches/ms-playwright") : path.join(os.homedir(), ".cache/ms-playwright");
  const noms = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort() : [];
  for (const n of noms.reverse()) for (const d of fs.readdirSync(path.join(cache, n))) for (const f of ["chrome-headless-shell", "headless_shell"]) {
    const p = path.join(cache, n, d, f);
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Chromium introuvable : npx playwright install chromium, ou CHROMIUM_PATH=<exécutable>");
}

export const TELEPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "fr-CH", timezoneId: "Asia/Bangkok" };
export const ORDINATEUR = { viewport: { width: 1440, height: 900 }, locale: "fr-CH", timezoneId: "Asia/Bangkok" };

export async function lancer({ racine, spki, hoteBase = null, portBase = null }) {
  const { chromium } = chargerPlaywright(racine);
  // Tout nom extérieur est coupé ; l'adresse de la base de l'outil mène à la base factice de cette machine, jamais à la vraie.
  const regles = [hoteBase ? `MAP ${hoteBase}:443 127.0.0.1:${portBase}` : null, "MAP * ~NOTFOUND", "EXCLUDE localhost", "EXCLUDE 127.0.0.1"].filter(Boolean).join(", ");
  return chromium.launch({ executablePath: executable(chromium), args: [`--ignore-certificate-errors-spki-list=${spki}`, `--host-resolver-rules=${regles}`, "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
}
