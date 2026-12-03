// Les relevés du mois dans un vrai navigateur, sur la démo : une archive d'un PDF par partenaire, la sélection, et le « PDF du mois »
// condensé qui prend moins de pages qu'une page par partenaire.
import fs from "node:fs";
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

// Les noms des fichiers d'une archive, lus dans son index (zip-simple.mjs : sans compression, noms en UTF-8).
function noms(zip) {
  const fin = zip.length - 22;
  let p = zip.readUInt32LE(fin + 16);
  return Array.from({ length: zip.readUInt16LE(fin + 10) }, () => {
    const n = zip.readUInt16LE(p + 28);
    const nom = zip.toString("utf8", p + 46, p + 46 + n);
    p += 46 + n;
    return nom;
  });
}
const pages = (pdf) => (pdf.toString("latin1").match(/\/Type \/Page /g) || []).length;

for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`relevés du mois, ${viewport.width} px : archive, sélection, PDF condensé`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    await gestion.entreprise("Excursions démo");
    await gestion.aller("#/fiduciaire");
    await page.locator("details.fid-reglages > summary").click();
    await page.locator('[id^="fid-reg-releves"]').check();
    await page.locator("details.fid-reglages button[type=submit]").click();
    await gestion.aller("#/fiduciaire/releves/2026-11");

    const cases = page.locator(".rel-ligne input[type=checkbox]");
    const total = await cases.count();
    expect(total).toBeGreaterThan(2);
    const sortir = async (nom) => {
      const [d] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), gestion.bouton(nom).click()]);
      return { nom: d.suggestedFilename(), octets: fs.readFileSync(await d.path()) };
    };

    const tout = await sortir("Un PDF par partenaire");
    expect(tout.nom).toBe("statements-2026-11-excursions.zip");
    expect(noms(tout.octets).filter((n) => n.startsWith("statement-"))).toHaveLength(total);
    expect(noms(tout.octets)).toContain("statements-2026-11-excursions-summary.pdf");

    await cases.first().uncheck();
    expect(await gestion.hash()).toBe("#/fiduciaire/releves/2026-11");
    const partiel = await sortir("Un PDF par partenaire");
    expect(partiel.nom).toBe("statements-2026-11-excursions-partial.zip");
    expect(noms(partiel.octets).filter((n) => n.startsWith("statement-"))).toHaveLength(total - 1);
    await page.locator(".rel-ligne input[type=checkbox]").first().check();

    const choix = page.locator('[id^="rel-mise-en-page"]');
    await expect(choix).toHaveValue("condense");
    const condense = await sortir("PDF du mois");
    await choix.selectOption("separe");
    const separe = await sortir("PDF du mois");
    expect(pages(separe.octets)).toBeGreaterThanOrEqual(total + 1);
    expect(pages(condense.octets)).toBeLessThan(pages(separe.octets));
    // Retenu sur l'appareil.
    await gestion.aller("#/fiduciaire");
    await gestion.aller("#/fiduciaire/releves/2026-11");
    await expect(page.locator('[id^="rel-mise-en-page"]')).toHaveValue("separe");
  });
}
