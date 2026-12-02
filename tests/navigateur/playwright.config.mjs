// Essais de Gestion dans un vrai navigateur, sur la démo : npm ci puis npx playwright install chromium-headless-shell, puis npm test
// (dans tests/navigateur). Un seul essai : npx playwright test parcours -g "voucher". Voir docs/gestion/ci.md.
import { defineConfig } from "@playwright/test";

// GESTION_EN_LIGNE : l'adresse publiée, pour « mettre-en-ligne.mjs --ecran ». La démo garde ses données dans le navigateur, rien n'est écrit.
const EN_LIGNE = process.env.GESTION_EN_LIGNE;
const PORT = Number(process.env.PORT_ESSAIS || 8497);
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.mjs",
  outputDir: "traces",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Aucune reprise : un essai qui passe une fois sur deux se voit tout de suite et se corrige.
  retries: 0,
  workers: process.env.CI ? 4 : undefined,
  // Larges exprès (R433-04) : chaque attente porte sur un état et finit dès qu'il est là, ces limites ne servent qu'à une machine saturée.
  timeout: 300_000,
  globalTimeout: 420_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["./sans-saut.mjs"], ...(process.env.CI ? [["github"]] : [])],
  use: {
    baseURL: EN_LIGNE || `http://127.0.0.1:${PORT}`,
    browserName: "chromium",
    locale: "fr-CH",
    timezoneId: "Asia/Bangkok",
    serviceWorkers: "block",
    actionTimeout: 30_000,
    contextOptions: { reducedMotion: "reduce" },
    // Sans la bande d'images (un tiers du temps des essais longs) : les états de la page et la capture finale suffisent à comprendre un échec.
    trace: { mode: "retain-on-failure", screenshots: false, sources: false },
    screenshot: "only-on-failure",
  },
  webServer: EN_LIGNE ? undefined : { command: "node serveur.mjs", url: `http://127.0.0.1:${PORT}/gestion/version.json`, reuseExistingServer: false, timeout: 60_000 },
});
