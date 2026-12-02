// Essais de Gestion dans un vrai navigateur, sur la démo : npm ci puis npx playwright install chromium-headless-shell, puis npm test
// (dans tests/navigateur). Un seul essai : npx playwright test parcours -g "voucher". Voir docs/gestion/ci.md.
import { defineConfig } from "@playwright/test";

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
  timeout: 60_000,
  globalTimeout: 170_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: "chromium",
    locale: "fr-CH",
    timezoneId: "Asia/Bangkok",
    serviceWorkers: "block",
    actionTimeout: 5_000,
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: { command: "node serveur.mjs", url: `http://127.0.0.1:${PORT}/gestion/version.json`, reuseExistingServer: false, timeout: 60_000 },
});
